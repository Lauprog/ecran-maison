/* Tableau de bord mural.
   Ecrit volontairement en JavaScript "ancien" (ES5 : var, function, XMLHttpRequest)
   pour fonctionner sans risque sur Safari 12 (iPad Mini 2, iOS 12.5.8).
   Pas de ?. ni ??, pas de fonctions flechees, pas de classes. */

(function () {
  'use strict';

  var RAFRAICHIR_DONNEES_MS = 5 * 60 * 1000;  // meteo, agenda, courses : toutes les 5 min
  var DUREE_PHOTO_MS = 15 * 1000;              // une photo toutes les 15 s
  var RECHARGEMENT_HEURE = 3;                  // rechargement complet de la page a 3 h du matin

  var JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var JOURS_COURTS = ['Dim.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.'];
  var MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet',
              'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  function $(id) { return document.getElementById(id); }
  function deux(n) { return (n < 10 ? '0' : '') + n; }
  function echapper(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- Alerte en cas de probleme (jamais d'ecran blanc silencieux) ---------- */
  var erreurs = {};   // source -> message particulier (ou true)
  function signaler(source, enErreur, message) {
    if (enErreur) { erreurs[source] = message || true; } else { delete erreurs[source]; }
    var liste = Object.keys(erreurs), reseau = [], autres = [];
    for (var i = 0; i < liste.length; i++) {
      if (erreurs[liste[i]] === true) { reseau.push(liste[i]); } else { autres.push(erreurs[liste[i]]); }
    }
    if (reseau.length) { autres.push('Serveur injoignable (' + reseau.join(', ') + ') — nouvel essai automatique'); }
    var a = $('alerte');
    a.textContent = autres.join(' · ');
    a.className = autres.length ? 'visible' : '';
  }
  window.onerror = function (msg) {
    var a = $('alerte');
    if (a) { a.textContent = 'Erreur : ' + msg; a.className = 'visible'; }
  };

  /* ---------- Acces au serveur, cle et chiffrement : voir commun.js ---------- */
  var appeler = Commun.appeler;

  // Sur GitHub Pages, la page est "statique" : les donnees sont des fichiers publies
  // par le PC (2 fois par jour) et les boutons ne peuvent pas encore piloter la maison.
  var STATIQUE = window.location.hostname.indexOf('github.io') >= 0 ||
                 /[?&]statique=1/.test(window.location.search);

  function messageCle(e) {
    var CLE = Commun.cle();
    if (!CLE) { return 'Clé de lecture absente : ouvre le lien de lien-tablette.txt sur l\'iPad'; }
    if (e.message === 'cle incorrecte') {
      return 'Clé de lecture incorrecte (' + CLE.length + ' caractères reçus sur 24) : rouvre le lien de lien-tablette.txt';
    }
    return 'Lecture impossible : ' + e.message;
  }

  function charger(nom, afficher) {
    appeler('GET', 'donnees/' + nom + '.json', function (err, donnees) {
      signaler(nom, !!err);
      if (err) { return; }
      function montrer(d) {
        afficher(d);
        var badge = $(nom + '-exemple');
        if (badge) { badge.className = d.exemple ? 'badge visible' : 'badge'; }
      }
      if (!donnees.chiffre) { montrer(donnees); return; }
      Commun.dechiffrer(donnees, function (e, clair) {
        signaler('clé', !!e, e ? messageCle(e) : '');
        if (!e) { montrer(clair); }
      });
    });
  }

  /* ---------- Theme selon la saison ---------- */
  function themeDuJour(d) {
    var force = /[?&]theme=([a-z]+)/.exec(window.location.search);  // ex. ?theme=automne pour tester
    if (force) { return force[1]; }
    var m = d.getMonth() + 1, j = d.getDate();
    if (m === 9 || m === 10) { return 'automne'; }                     // 01/09 - 31/10
    if (m === 11 || m === 12) { return 'noel'; }                       // 01/11 - 31/12
    if (m === 1 || m === 2 || (m === 3 && j <= 30)) { return 'pastel'; } // 01/01 - 30/03
    return 'flashy';                                                   // 31/03 - 31/08
  }
  var DECOR = { automne: '🍂', noel: '🎄', pastel: '🌸', flashy: '☀️' };
  var themeActuel = '';

  /* ---------- Heure et date (chaque seconde) ---------- */
  var jourAffiche = -1;
  function tic() {
    var d = new Date();
    $('heure').innerHTML = deux(d.getHours()) + ':' + deux(d.getMinutes()) +
      '<span class="secondes">' + deux(d.getSeconds()) + '</span>';

    if (d.getDate() !== jourAffiche) {
      jourAffiche = d.getDate();
      var theme = themeDuJour(d);
      $('date').textContent = JOURS[d.getDay()] + ' ' + d.getDate() + ' ' + MOIS[d.getMonth()] +
        ' ' + d.getFullYear() + '  ' + (DECOR[theme] || '');
      if (theme !== themeActuel) { themeActuel = theme; document.body.className = 'theme-' + theme; }
      charger('agenda', afficherAgenda);  // nouveau jour : nouvel agenda
    }

    if (d.getMinutes() === 0 && d.getSeconds() === 0) { marquerAgenda(); }
    if (d.getHours() === RECHARGEMENT_HEURE && d.getMinutes() === 0 && d.getSeconds() === 0) {
      window.location.reload();
    }
  }

  /* ---------- Meteo ----------
     1. Le PC publie la meteo (donnees/meteo.json) a chaque publication, avec les coordonnees.
     2. Entre deux publications, l'iPad demande lui-meme la meteo a Open-Meteo toutes les 15 min
        (gratuit, sans cle). S'il n'y arrive pas, il garde la version publiee par le PC. */
  var METEO_DIRECTE_MS = 15 * 60 * 1000;
  var codesMeteo = null, meteoPubliee = null, meteoDirecteA = 0;

  function afficherMeteoPubliee(m) {
    meteoPubliee = m;
    // ne pas remplacer une meteo directe recente par la version (plus ancienne) du PC
    if (Date.now() - meteoDirecteA > 2 * METEO_DIRECTE_MS) { afficherMeteo(m); }
    if (!meteoDirecteA) { meteoDirecte(); }
  }

  function meteoDirecte() {
    var m = meteoPubliee;
    if (!m || !m.latitude || !codesMeteo) { return; }
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(m.latitude) +
      '&longitude=' + encodeURIComponent(m.longitude) +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Europe%2FParis&forecast_days=4';
    appeler('GET', url, function (err, r) {
      if (err || !r.current || !r.daily) { return; }  // silencieux : on garde la meteo publiee
      var c = r.current, d = r.daily;
      var info = codesMeteo[String(c.weather_code)] || {};
      var prev = [];
      for (var i = 1; i < d.time.length; i++) {
        var p = d.time[i].split('-');
        var jour = (i === 1) ? 'Demain' :
          JOURS_COURTS[new Date(+p[0], +p[1] - 1, +p[2]).getDay()];
        prev.push({ jour: jour, icone: (codesMeteo[String(d.weather_code[i])] || {}).jour || '',
                    min: d.temperature_2m_min[i], max: d.temperature_2m_max[i] });
      }
      meteoDirecteA = Date.now();
      afficherMeteo({
        lieu: m.lieu, temperature: c.temperature_2m, ressenti: c.apparent_temperature,
        description: info.texte || '', icone: c.is_day ? info.jour : (info.nuit || info.jour),
        humidite: c.relative_humidity_2m, vent: c.wind_speed_10m,
        min: d.temperature_2m_min[0], max: d.temperature_2m_max[0],
        previsions: prev, releve: c.time.substr(11, 5)
      });
      $('meteo-exemple').className = 'badge';
    });
  }

  function afficherMeteo(m) {
    $('meteo-releve').textContent = m.releve ? 'à ' + m.releve : '';
    $('meteo-lieu').textContent = m.lieu || 'Météo';
    $('meteo-icone').textContent = m.icone || '';
    $('meteo-temp').textContent = Math.round(m.temperature) + '°';
    $('meteo-detail').innerHTML =
      echapper(m.description) + ' · ressenti ' + Math.round(m.ressenti) + '°<br>' +
      'min ' + Math.round(m.min) + '° · max ' + Math.round(m.max) + '° · vent ' + Math.round(m.vent) + ' km/h';
    var html = '';
    var p = m.previsions || [];
    for (var i = 0; i < p.length; i++) {
      html += '<div class="prevision"><span class="icone">' + echapper(p[i].icone) + '</span>' +
        '<span class="jour">' + echapper(p[i].jour) + '</span><br>' +
        Math.round(p[i].min) + '° / ' + Math.round(p[i].max) + '°</div>';
    }
    $('meteo-previsions').innerHTML = html;
  }

  /* ---------- Agenda du jour ---------- */
  var evenements = [], agendaErreur = '', AGENDA_MAX = 6;   // 6 lignes tiennent dans le cadre
  function aujourdhui() {
    var d = new Date();
    return d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate());
  }
  function afficherAgenda(a) {
    // Le fichier contient plusieurs jours (publie le soir pour le lendemain) :
    // on ne garde que les evenements d'aujourd'hui (ou sans date = exemples).
    var jour = aujourdhui(), tous = a.evenements || [];
    evenements = [];
    for (var k = 0; k < tous.length; k++) {
      if (!tous[k].date || tous[k].date === jour) { evenements.push(tous[k]); }
    }
    agendaErreur = a.erreur || '';
    marquerAgenda();
  }
  function estPasse(e, maintenant) {
    if (e.journee) { return false; }
    return e.fin ? e.fin <= maintenant : e.debut < maintenant;
  }
  // Redessine la liste (chaque minute) : passe = grise, en cours = en couleur.
  // Si tout ne tient pas, les evenements deja termines disparaissent en premier.
  function marquerAgenda() {
    var d = new Date();
    var maintenant = deux(d.getHours()) + ':' + deux(d.getMinutes());
    var liste = evenements.slice(0);
    var i;
    if (liste.length > AGENDA_MAX) {
      liste = [];
      for (i = 0; i < evenements.length; i++) { if (!estPasse(evenements[i], maintenant)) { liste.push(evenements[i]); } }
    }
    var place = liste.length > AGENDA_MAX ? AGENDA_MAX - 1 : AGENDA_MAX;
    var html = '';
    for (i = 0; i < liste.length && i < place; i++) {
      var e = liste[i], cls = '';
      if (estPasse(e, maintenant)) { cls = 'passe'; }
      else if (!e.journee && e.debut <= maintenant && e.fin && maintenant < e.fin) { cls = 'encours'; }
      html += '<li' + (cls ? ' class="' + cls + '"' : '') + '>' +
        (e.journee ? '<span class="h jour">Jour</span>' : '<span class="h">' + echapper(e.debut) + '</span>') +
        echapper(e.titre) + '</li>';
    }
    if (liste.length > place) { html += '<li class="vide">+ ' + (liste.length - place) + ' autre(s) aujourd\'hui</li>'; }
    if (!html) {
      html = '<li class="vide">' + (agendaErreur ? echapper(agendaErreur) :
        (evenements.length ? 'Plus rien de prévu aujourd\'hui' : 'Rien de prévu aujourd\'hui')) + '</li>';
    }
    $('agenda').innerHTML = html;
  }

  /* ---------- Courses ----------
     Liste partagee avec le telephone (commun.js) : on touche un article pour le cocher,
     la case du bas sert a en ajouter. Sans liste partagee configuree : exemple publie par le PC. */
  var courses = null;
  function afficherCourses(c) {
    var art = Commun.trier(c.articles || []);
    // 5 lignes tiennent au-dessus de la case d'ajout ; au-dela, 2 colonnes (10), puis "+ N autres"
    var deuxColonnes = art.length > 5, max = deuxColonnes ? 10 : 5;
    var place = art.length > max ? max - 1 : max;
    var html = '';
    for (var i = 0; i < art.length && i < place; i++) {
      html += '<li' + (art[i].fait ? ' class="fait"' : '') + (art[i].id ? ' data-id="' + echapper(art[i].id) + '"' : '') +
        '><span class="puce">' + (art[i].fait ? '✓' : art[i].rayon.icone) + '</span>' + echapper(art[i].nom) + '</li>';
    }
    if (art.length > place) { html += '<li class="vide">+ ' + (art.length - place) + ' autre(s)</li>'; }
    if (!html) { html = '<li class="vide">' + (c.erreur ? echapper(c.erreur) : 'Rien à acheter 🎉') + '</li>'; }
    $('courses').className = 'liste' + (deuxColonnes ? ' deux-colonnes' : '');
    $('courses').innerHTML = html;
    var coches = 0;
    for (i = 0; i < art.length; i++) { if (art[i].fait) { coches++; } }
    $('courses-vider').style.display = (courses && coches) ? '' : 'none';
  }

  function demarrerCourses() {
    if (!Commun.listePartagee()) {   // pas encore de liste partagee : exemple en lecture seule
      $('courses-ajout').style.display = 'none';
      charger('courses', afficherCourses);
      return;
    }
    courses = Commun.ListeCourses(afficherCourses, function (err) {
      signaler('liste de courses', !!err, err ? (err.message === 'cle incorrecte' ? messageCle(err) :
        'Liste de courses non synchronisée (' + err.message + ') — nouvel essai automatique') : '');
    });
    $('courses').addEventListener('click', function (ev) {
      var li = ev.target;
      while (li && li !== this && !li.getAttribute('data-id')) { li = li.parentNode; }
      if (!li || li === this) { return; }
      courses.cocher(li.getAttribute('data-id'), li.className.indexOf('fait') < 0);
    });
    $('courses-ajout').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var champ = $('courses-texte');
      courses.ajouter(champ.value);
      champ.value = '';
      champ.blur();   // referme le clavier
    });
    $('courses-vider').addEventListener('click', function () { courses.retirerCoches(); });
    courses.synchro();
    setInterval(function () { courses.synchro(); }, 30 * 1000);   // changements faits sur le telephone
  }

  /* ---------- Photos (fondu enchaine, change toutes les 15 s) ---------- */
  // Photos de l'album iCloud : chiffrees, dechiffrees une par une au moment de les montrer.
  var photos = [], photosChiffrees = false, indexPhoto = 0, imageVisible = 'a', enChargement = false;
  function afficherPhotos(p) {
    var avant = photos.join('|');
    photos = p.photos || [];
    photosChiffrees = !!p.chiffrees;
    if (photos.join('|') !== avant) {          // nouvel album : on repart d'une photo au hasard
      indexPhoto = Math.floor(Math.random() * photos.length) - 1;
      montrerPhoto();
    }
  }
  function adresseFinale(url, rappel) {
    if (!photosChiffrees) { rappel(null, url); return; }
    Commun.imageChiffree(url, rappel);
  }
  function montrerPhoto() {
    if (!photos.length || enChargement) { return; }
    indexPhoto = (indexPhoto + 1) % photos.length;
    var cachee = $(imageVisible === 'a' ? 'photo-b' : 'photo-a');
    var montree = $(imageVisible === 'a' ? 'photo-a' : 'photo-b');
    enChargement = true;
    adresseFinale(photos[indexPhoto], function (err, adresse) {
      if (err) {
        enChargement = false;
        if (err.message === 'cle incorrecte' || err.message === 'cle absente') { signaler('photos', true, messageCle(err)); }
        return;                                // photo illisible : on passe a la suivante au prochain tour
      }
      signaler('photos', false);
      cachee.onload = function () {
        cachee.onload = cachee.onerror = null;   // sinon il se redeclenche quand on vide l'image plus tard
        cachee.className = 'photo visible';
        montree.className = 'photo';
        imageVisible = (imageVisible === 'a') ? 'b' : 'a';
        var ancienne = montree.getAttribute('src');   // libere la memoire de l'avant-derniere photo
        if (ancienne && ancienne.indexOf('blob:') === 0) {
          setTimeout(function () {
            if (montree.getAttribute('src') !== ancienne) { return; }   // deja remplacee par une nouvelle photo
            montree.onload = montree.onerror = null;
            montree.removeAttribute('src');
            URL.revokeObjectURL(ancienne);
          }, 2500);
        }
        enChargement = false;
      };
      cachee.onerror = function () { cachee.onload = cachee.onerror = null; enChargement = false; };
      cachee.src = adresse;
    });
  }
  function photoSuivante() { if (photos.length > 1) { montrerPhoto(); } }

  /* ---------- Horoscope du jour (horoscope.js) : recalcule chaque minute, change a minuit ---------- */
  var horoscopeDu = '';
  function afficherHoroscope() {
    var d = new Date(), cle = d.toDateString();
    if (cle === horoscopeDu) { return; }
    horoscopeDu = cle;
    var signes = Horoscope.duJour(d), html = '';
    for (var i = 0; i < signes.length; i++) {
      var s = signes[i], etoiles = '';
      for (var e = 1; e <= 5; e++) { etoiles += e <= s.etoiles ? '★' : '<span class="eteinte">★</span>'; }
      html += '<div class="signe"><div class="entete"><span class="symbole">' + s.symbole + '</span>' +
        echapper(s.nom) + '<span class="etoiles">' + etoiles + '</span></div>' +
        '<div class="texte">' + echapper(s.texte) + '</div></div>';
    }
    $('horoscope').innerHTML = html;
  }

  /* ---------- Heure de la derniere publication par le PC ---------- */
  function afficherMaj(m) {
    $('maj').textContent = m.texte ? 'Mis à jour ' + m.texte : '';
  }

  /* ---------- Demarrage et mises a jour automatiques ---------- */
  function chargerDonnees() {
    charger('meteo', afficherMeteoPubliee);
    charger('agenda', afficherAgenda);
    if (!courses) { charger('courses', afficherCourses); }
    charger('photos', afficherPhotos);
    charger('maj', afficherMaj);
  }

  tic();
  var dg = $('diag');            // le script tourne : on retire le message de chargement
  if (dg) { dg.style.display = 'none'; }
  setInterval(tic, 1000);
  appeler('GET', 'codes-meteo.json', function (err, codes) {
    if (!err) { codesMeteo = codes; meteoDirecte(); }
  });
  demarrerCourses();
  chargerDonnees();
  afficherHoroscope();
  setInterval(meteoDirecte, METEO_DIRECTE_MS);
  setInterval(chargerDonnees, RAFRAICHIR_DONNEES_MS);
  setInterval(afficherHoroscope, 60 * 1000);
  setInterval(photoSuivante, DUREE_PHOTO_MS);
  setInterval(marquerAgenda, 60 * 1000);
})();
