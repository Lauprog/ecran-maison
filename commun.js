/* Partie commune a la tablette (index.html) et au telephone (courses.html).
   JavaScript ES5 pour Safari 12 : var, function, XMLHttpRequest, Promise (WebCrypto).

   - Parametres secrets recus par le lien (apres le #, jamais envoyes a un serveur) et memorises
     sur l'appareil : cle (lecture des donnees chiffrees), liste (note secrete GitHub), jeton (ecriture).
   - Chiffrement AES-256-CBC + signature HMAC-SHA256, meme methode que chiffrement.ps1.
   - Liste de courses partagee : rangee chiffree dans une note secrete GitHub (Gist). */

var Commun = (function () {
  'use strict';

  /* ---------- Parametres du lien (#cle=...&liste=...&jeton=...) ---------- */
  var params = {};
  (function () {
    var morceaux = window.location.hash.replace(/^#/, '').split('&');
    for (var i = 0; i < morceaux.length; i++) {
      var j = morceaux[i].indexOf('=');
      if (j <= 0) { continue; }
      var v = morceaux[i].substring(j + 1);
      try { v = decodeURIComponent(v); } catch (e) { /* garde tel quel */ }
      params[morceaux[i].substring(0, j).toLowerCase()] = v;
    }
    // cle tapee a la main : majuscules, espaces, tirets en trop sont ignores
    if (params.cle) { params.cle = params.cle.toLowerCase().replace(/[^a-z0-9]/g, ''); }
  })();

  function memoire(nom) {
    var v = params[nom] || null;
    try {
      if (v) { localStorage.setItem(nom, v); } else { v = localStorage.getItem(nom); }
    } catch (e) { /* stockage indisponible : on garde la valeur du lien */ }
    return v;
  }
  var CLE = memoire('cle'), LISTE = memoire('liste'), JETON = memoire('jeton');
  // pour les essais uniquement : autre adresse d'API, seulement sur ce PC (localhost)
  var API_GIST = (params.api && /^http:\/\/localhost[:\/]/.test(params.api)) ? params.api : 'https://api.github.com';

  /* ---------- Acces reseau ---------- */
  // options : { entetes: {...}, corps: objet JSON, sansAntiCache: true }
  function appeler(methode, url, rappel, options) {
    options = options || {};
    var xhr = new XMLHttpRequest();
    xhr.open(methode, options.sansAntiCache ? url : url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), true);
    xhr.timeout = 15000;
    var e = options.entetes || {};
    for (var nom in e) { if (e.hasOwnProperty(nom)) { xhr.setRequestHeader(nom, e[nom]); } }
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        var donnees;
        try { donnees = JSON.parse(xhr.responseText); } catch (err) { rappel(err); return; }
        rappel(null, donnees);
      } else {
        rappel(new Error('HTTP ' + xhr.status));
      }
    };
    xhr.onerror = function () { rappel(new Error('reseau')); };
    xhr.ontimeout = function () { rappel(new Error('delai')); };
    if (options.corps !== undefined) {
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify(options.corps));
    } else {
      xhr.send();
    }
  }

  /* ---------- Chiffrement ---------- */
  function base64VersOctets(s) {
    var bin = atob(s), o = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { o[i] = bin.charCodeAt(i); }
    return o;
  }
  function octetsVersBase64(o) {
    var bin = '';
    for (var i = 0; i < o.length; i++) { bin += String.fromCharCode(o[i]); }
    return btoa(bin);
  }
  function coller(a, b) {
    var r = new Uint8Array(a.length + b.length);
    r.set(a); r.set(b, a.length);
    return r;
  }
  var promesseCles = null;
  function cles() {
    if (!CLE) { return Promise.reject(new Error('cle absente')); }
    if (!window.crypto || !window.crypto.subtle) { return Promise.reject(new Error('chiffrement non pris en charge')); }
    if (!promesseCles) {
      var sub = window.crypto.subtle;
      var empreinte = function (t) { return sub.digest('SHA-256', new TextEncoder().encode(t)); };
      promesseCles = Promise.all([empreinte('chiffrement:' + CLE), empreinte('signature:' + CLE)]).then(function (k) {
        return Promise.all([
          sub.importKey('raw', k[0], { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']),
          sub.importKey('raw', k[1], { name: 'HMAC', hash: { name: 'SHA-256' } }, false, ['sign', 'verify'])
        ]);
      }).then(function (c) { return { aes: c[0], hmac: c[1] }; });
    }
    return promesseCles;
  }

  function dechiffrer(paquet, rappel) {
    var sub = window.crypto && window.crypto.subtle;
    cles().then(function (c) {
      var iv = base64VersOctets(paquet.iv), chiffre = base64VersOctets(paquet.donnees), mac = base64VersOctets(paquet.mac);
      return sub.verify('HMAC', c.hmac, mac, coller(iv, chiffre)).then(function (ok) {
        if (!ok) { throw new Error('cle incorrecte'); }
        return sub.decrypt({ name: 'AES-CBC', iv: iv }, c.aes, chiffre);
      });
    }).then(function (clair) {
      rappel(null, JSON.parse(new TextDecoder('utf-8').decode(clair)));
    }).catch(function (e) { rappel(e); });
  }

  // Photo chiffree par le PC (Protect-Octets) : IV (16) + signature (32) + donnees.
  // Rend une adresse "blob:" a mettre dans une <img> (a liberer ensuite avec URL.revokeObjectURL).
  function imageChiffree(url, rappel) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);              // nom de fichier unique par photo : le cache du navigateur suffit
    xhr.responseType = 'arraybuffer';
    xhr.timeout = 30000;
    xhr.onload = function () {
      if (xhr.status < 200 || xhr.status >= 300) { rappel(new Error('HTTP ' + xhr.status)); return; }
      var tout = new Uint8Array(xhr.response);
      if (tout.length < 64) { rappel(new Error('photo abimee')); return; }
      var iv = tout.subarray(0, 16), mac = tout.subarray(16, 48), chiffre = tout.subarray(48);
      var sub = window.crypto && window.crypto.subtle;
      cles().then(function (c) {
        return sub.verify('HMAC', c.hmac, mac, coller(iv, chiffre)).then(function (ok) {
          if (!ok) { throw new Error('cle incorrecte'); }
          return sub.decrypt({ name: 'AES-CBC', iv: iv }, c.aes, chiffre);
        });
      }).then(function (clair) {
        rappel(null, URL.createObjectURL(new Blob([clair], { type: 'image/jpeg' })));
      }).catch(function (e) { rappel(e); });
    };
    xhr.onerror = function () { rappel(new Error('reseau')); };
    xhr.ontimeout = function () { rappel(new Error('delai')); };
    xhr.send();
  }

  function chiffrer(objet, rappel) {
    var sub = window.crypto && window.crypto.subtle;
    var iv = new Uint8Array(16);
    cles().then(function (c) {
      window.crypto.getRandomValues(iv);
      return sub.encrypt({ name: 'AES-CBC', iv: iv }, c.aes, new TextEncoder().encode(JSON.stringify(objet)))
        .then(function (ct) {
          ct = new Uint8Array(ct);
          return sub.sign('HMAC', c.hmac, coller(iv, ct)).then(function (mac) {
            rappel(null, { chiffre: true, iv: octetsVersBase64(iv), donnees: octetsVersBase64(ct),
                           mac: octetsVersBase64(new Uint8Array(mac)) });
          });
        });
    }).catch(function (e) { rappel(e); });
  }

  /* ---------- Note secrete GitHub (Gist) contenant la liste chiffree ---------- */
  var FICHIER = 'courses.json';
  function entetesGist() {
    return { 'Authorization': 'Bearer ' + JETON, 'Accept': 'application/vnd.github+json' };
  }
  function lireNote(rappel) {
    appeler('GET', API_GIST + '/gists/' + encodeURIComponent(LISTE), function (err, note) {
      if (err) { rappel(err); return; }
      var f = note.files && note.files[FICHIER];
      if (!f || !f.content) { rappel(null, { articles: [] }); return; }
      var paquet;
      try { paquet = JSON.parse(f.content); } catch (e) { rappel(e); return; }
      dechiffrer(paquet, rappel);
    }, { entetes: entetesGist() });
  }
  function ecrireNote(liste, rappel) {
    chiffrer(liste, function (err, paquet) {
      if (err) { rappel(err); return; }
      var fichiers = {};
      fichiers[FICHIER] = { content: JSON.stringify(paquet) };
      appeler('PATCH', API_GIST + '/gists/' + encodeURIComponent(LISTE), function (e2) { rappel(e2); },
        { entetes: entetesGist(), corps: { files: fichiers }, sansAntiCache: true });
    });
  }

  /* ---------- Liste de courses partagee ----------
     Chaque geste (ajout, coche, retrait) est mis en file d'attente et affiche tout de suite.
     La synchronisation relit la note, applique les gestes en attente, puis la reecrit :
     deux appareils peuvent modifier la liste sans s'ecraser. */
  function nouvelId() { return Date.now().toString(36) + Math.random().toString(36).substring(2, 6); }

  function appliquer(liste, op) {
    var art = liste.articles, res = [], i, trouve = false;
    for (i = 0; i < art.length; i++) {
      var a = art[i];
      if (op.type === 'retirer-coches' && a.fait) { continue; }
      if (op.type === 'supprimer' && a.id === op.id) { continue; }
      if (op.type === 'cocher' && a.id === op.id) { a = { id: a.id, nom: a.nom, fait: op.fait }; }
      if (op.type === 'ajouter' && a.id === op.id) { trouve = true; }
      res.push(a);
    }
    if (op.type === 'ajouter' && !trouve) { res.push({ id: op.id, nom: op.nom, fait: false }); }
    return { articles: res };
  }

  function ListeCourses(surChangement, surEtat) {
    var etat = { articles: [] }, attente = [], enCours = false, encore = false;

    function vue() {
      var l = etat;
      for (var i = 0; i < attente.length; i++) { l = appliquer(l, attente[i]); }
      return l;
    }
    function fin(err) {
      enCours = false;
      surEtat(err || null, attente.length);
      surChangement(vue());
      if (encore) { encore = false; synchro(); }
    }
    function synchro() {
      if (enCours) { encore = true; return; }
      enCours = true;
      lireNote(function (err, liste) {
        if (err) { fin(err); return; }
        etat = { articles: liste.articles || [] };
        if (!attente.length) { fin(null); return; }
        var envoyes = attente.length, nouvelle = vue();
        nouvelle.maj = new Date().toISOString();
        ecrireNote(nouvelle, function (e2) {
          if (!e2) { etat = { articles: nouvelle.articles }; attente = attente.slice(envoyes); }
          fin(e2);
        });
      });
    }
    function geste(op) { attente.push(op); surChangement(vue()); synchro(); }

    return {
      ajouter: function (nom) {
        nom = String(nom || '').replace(/\s+/g, ' ').replace(/^\s|\s$/g, '');
        if (nom) { geste({ type: 'ajouter', id: nouvelId(), nom: nom.substring(0, 60) }); }
      },
      cocher: function (id, fait) { geste({ type: 'cocher', id: id, fait: !!fait }); },
      supprimer: function (id) { geste({ type: 'supprimer', id: id }); },
      retirerCoches: function () { geste({ type: 'retirer-coches' }); },
      synchro: synchro,
      vue: vue
    };
  }

  // Articles a acheter d'abord, articles coches ensuite
  /* ---------- Rayons : classement automatique d'apres le nom de l'article ----------
     L'ordre des lignes compte : les rayons les plus precis d'abord
     ("creme solaire" -> Hygiene avant Cremerie, "jus d'orange" -> Boissons avant Fruits). */
  var RAYONS = [
    ['Bébé', '🍼', 'couche,lingette bebe,lait bebe,lait infantile,petit pot,biberon,tetine,blédina,bledina'],
    ['Animaux', '🐾', 'croquette,patee,litiere,friandise chat,friandise chien,os a macher'],
    ['Hygiène & beauté', '🧴', 'shampooing,shampoing,apres-shampooing,gel douche,savon,dentifrice,brosse a dent,deodorant,deo ,rasoir,mousse a raser,coton,' +
      'creme solaire,creme hydratante,creme mains,maquillage,demaquillant,serviette hygienique,tampon,protege,mouchoir,papier toilette,' +
      'pq,vernis,parfum,lessive bebe,bain de bouche,fil dentaire,pansement,doliprane,medicament,vitamine,laque,gel coiffant'],
    ['Entretien', '🧽', 'lessive,adoucissant,liquide vaisselle,produit vaisselle,pastille lave,tablette lave,eponge,javel,nettoyant,' +
      'desinfectant,sac poubelle,sacs poubelle,essuie-tout,sopalin,papier alu,aluminium,film alimentaire,papier cuisson,serpillere,' +
      'balai,ampoule,pile,allumette,bougie,detartrant,wc,anticalcaire,sel lave,liquide de rincage,gant menage,vinaigre menager'],
    ['Boissons', '🥤', 'eau,jus,soda,coca,limonade,sirop,biere,vin,rose,champagne,cidre,pastis,whisky,rhum,vodka,apero,ice tea,' +
      'schweppes,orangina,perrier,badoit,evian,cristaline,san pellegrino,boisson'],
    ['Surgelés', '❄️', 'surgele,glace,glaçon,glacon,frite,esquimau,sorbet,poisson pane,cordon bleu,nugget,pizza surgelee'],
    ['Fruits & légumes', '🥕', 'pomme,poire,banane,orange,clementine,mandarine,citron,pamplemousse,raisin,fraise,framboise,myrtille,' +
      'cerise,abricot,peche,nectarine,prune,melon,pasteque,kiwi,ananas,mangue,avocat,figue,grenade,fruit,tomate,carotte,courgette,' +
      'aubergine,poivron,concombre,salade,laitue,mache,roquette,epinard,poireau,oignon,echalote,ail,pomme de terre,patate,haricot vert,' +
      'petit pois,brocoli,chou,celeri,radis,navet,betterave,champignon,potiron,courge,butternut,fenouil,artichaut,asperge,persil,' +
      'basilic,coriandre,ciboulette,menthe,thym,romarin,legume,endive,mais doux,gingembre'],
    ['Boulangerie', '🥖', 'pain,baguette,brioche,croissant,pain au chocolat,chocolatine,pain de mie,biscotte,viennoiserie,galette des rois,' +
      'wrap,tortilla,pain burger,pain hamburger,pain hot dog,pita'],
    ['Viandes & poissons', '🥩', 'viande,boeuf,steak,hache,poulet,dinde,canard,porc,cote,roti,escalope,saucisse,merguez,chipolata,' +
      'agneau,veau,lapin,jambon,lardon,bacon,chorizo,saucisson,pate,rillette,salami,terrine,foie gras,knacki,poisson,saumon,thon frais,cabillaud,colin,' +
      'merlu,dorade,bar,sardine fraiche,crevette,moule,gambas,surimi,calamar,filet'],
    ['Crèmerie', '🧀', 'lait,beurre,fromage,yaourt,yogourt,yaourts,creme fraiche,creme liquide,creme,oeuf,œuf,emmental,gruyere,comte,' +
      'mozzarella,parmesan,camembert,brie,chevre,feta,raclette,roquefort,bleu,petit suisse,fromage blanc,skyr,dessert lacte,' +
      'flan,creme dessert,pate feuilletee,pate brisee,pate sablee,pate a pizza,gnocchi,ravioli frais,danette,margarine,mascarpone,ricotta,kiri,babybel,vache qui rit'],
    ['Épicerie sucrée', '🍫', 'sucre,chocolat,nutella,pate a tartiner,confiture,miel,cafe,the,tisane,infusion,cacao,biscuit,gateau,' +
      'cookie,madeleine,cereale,muesli,granola,compote,bonbon,farine,levure,sucre vanille,vanille,caramel,crepe,gaufre,pain d\'epice,' +
      'chocolat en poudre,ricore,capsule,dosette,flocon d\'avoine,sirop d\'erable'],
    ['Épicerie salée', '🥫', 'pates,spaghetti,tagliatelle,penne,fusilli,coquillette,lasagne,riz,semoule,quinoa,boulgour,lentille,' +
      'pois chiche,haricot rouge,conserve,thon,sardine,maquereau,sauce,ketchup,mayonnaise,moutarde,vinaigre,huile,sel,poivre,epice,' +
      'cumin,curry,paprika,bouillon,cube,soupe,chips,cacahuete,biscuit apero,olive,cornichon,puree,pesto,sauce tomate,coulis,' +
      'concentre de tomate,mais,chapelure,noix,amande,noisette,pistache,fruits secs,raisins secs']
  ];
  // ordre d'affichage = parcours dans le magasin (frais d'abord, maison a la fin)
  var ORDRE_MAGASIN = ['Fruits & légumes', 'Boulangerie', 'Viandes & poissons', 'Crèmerie', 'Épicerie salée', 'Épicerie sucrée',
    'Boissons', 'Surgelés', 'Bébé', 'Animaux', 'Hygiène & beauté', 'Entretien'];
  var AUTRE = { nom: 'Autres', icone: '🛒', ordre: ORDRE_MAGASIN.length };

  function simplifier(t) {
    t = String(t || '').toLowerCase();
    if (t.normalize) { t = t.normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    return ' ' + t.replace(/œ/g, 'oe').replace(/[’']/g, '\'') + ' ';
  }
  var motsRayons = [];
  for (var r = 0; r < RAYONS.length; r++) {
    var mots = RAYONS[r][2].split(','), liste = [];
    for (var m = 0; m < mots.length; m++) {
      var mot = simplifier(mots[m]).replace(/^\s+|\s+$/g, '');
      if (mot) { liste.push(mot); }
    }
    motsRayons.push(liste);
  }
  // Le mot-cle doit etre un mot entier du nom, au pluriel ou au feminin pres ("tomates", "hachee") ;
  // "bar" ne trouve donc pas "barre".
  function trouve(t, mot) {
    var p = t.indexOf(mot);
    while (p >= 0) {
      var suite = t.substring(p + mot.length);
      if (!/[a-z0-9]/.test(t.charAt(p - 1)) && /^(s|x|e|es)?[^a-z0-9]/.test(suite)) { return true; }
      p = t.indexOf(mot, p + 1);
    }
    return false;
  }
  var PRIORITAIRES = 6;   // Bebe ... Surgeles : "jus d'orange", "glace vanille", "creme solaire" y vont d'office
  function rayon(nom) {
    var t = simplifier(nom), meilleur = -1, longueur = 0;
    for (var i = 0; i < motsRayons.length; i++) {
      for (var j = 0; j < motsRayons[i].length; j++) {
        var mot = motsRayons[i][j];
        if (mot.length > longueur && trouve(t, mot)) { meilleur = i; longueur = mot.length; }
      }
      if (meilleur >= 0 && i < PRIORITAIRES) { break; }
    }
    // ailleurs, le mot-cle le plus long l'emporte : "pomme de terre" (legume), "pates" (epicerie) / "pate" (charcuterie)
    if (meilleur < 0) { return AUTRE; }
    var nomRayon = RAYONS[meilleur][0];
    return { nom: nomRayon, icone: RAYONS[meilleur][1], ordre: ORDRE_MAGASIN.indexOf(nomRayon) };
  }

  // A acheter d'abord, ranges par rayon (ordre d'ajout garde dans un rayon), puis les articles coches
  function trier(articles) {
    var a = [], b = [];
    for (var i = 0; i < articles.length; i++) {
      var x = articles[i];
      (x.fait ? b : a).push({ id: x.id, nom: x.nom, fait: x.fait, rayon: rayon(x.nom), rang: i });
    }
    a.sort(function (x, y) { return (x.rayon.ordre - y.rayon.ordre) || (x.rang - y.rang); });
    return a.concat(b);
  }

  function echapper(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  return {
    appeler: appeler,
    dechiffrer: dechiffrer,
    imageChiffree: imageChiffree,
    chiffrer: chiffrer,
    cle: function () { return CLE; },
    listePartagee: function () { return !!(CLE && LISTE && JETON); },
    ListeCourses: ListeCourses,
    trier: trier,
    rayon: rayon,
    echapper: echapper
  };
})();
