/* Tableau de bord mural.
   Ecrit volontairement en JavaScript "ancien" (ES5 : var, function, XMLHttpRequest)
   pour fonctionner sans risque sur Safari 12 (iPad Mini 2, iOS 12.5.8).
   Pas de ?. ni ??, pas de fonctions flechees, pas de classes. */

(function () {
  'use strict';

  var RAFRAICHIR_DONNEES_MS = 5 * 60 * 1000;  // meteo, agenda, courses : toutes les 5 min
  var RAFRAICHIR_LUMIERES_MS = 30 * 1000;      // lumieres : toutes les 30 s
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

  /* ---------- Acces au serveur ---------- */
  function appeler(methode, url, rappel) {
    var xhr = new XMLHttpRequest();
    xhr.open(methode, url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), true);
    xhr.timeout = 15000;
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        var donnees;
        try { donnees = JSON.parse(xhr.responseText); } catch (e) { rappel(e); return; }
        rappel(null, donnees);
      } else {
        rappel(new Error('HTTP ' + xhr.status));
      }
    };
    xhr.onerror = function () { rappel(new Error('reseau')); };
    xhr.ontimeout = function () { rappel(new Error('delai')); };
    xhr.send();
  }

  // Sur GitHub Pages, la page est "statique" : les donnees sont des fichiers publies
  // par le PC (2 fois par jour) et les boutons ne peuvent pas encore piloter la maison.
  var STATIQUE = window.location.hostname.indexOf('github.io') >= 0 ||
                 /[?&]statique=1/.test(window.location.search);

  /* ---------- Cle de lecture des donnees chiffrees (agenda, courses) ----------
     Elle arrive par le lien de la tablette (#cle=...) et reste memorisee sur l'iPad.
     Elle n'est jamais envoyee a GitHub (la partie apres # ne quitte pas l'appareil). */
  var CLE = null;
  (function () {
    var m = /[#&]cle=([^&]*)/i.exec(window.location.hash), saisie = null;
    if (m) {
      // tolerant a la saisie a la main : majuscules, espaces, tirets en trop sont ignores
      try { saisie = decodeURIComponent(m[1]); } catch (e) { saisie = m[1]; }
      saisie = saisie.toLowerCase().replace(/[^a-z0-9]/g, '');
    }
    try {
      if (saisie) { CLE = saisie; localStorage.setItem('cle', CLE); }
      else { CLE = localStorage.getItem('cle'); }
    } catch (e) { CLE = saisie; }
  })();

  function base64VersOctets(s) {
    var bin = atob(s), o = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { o[i] = bin.charCodeAt(i); }
    return o;
  }
  function empreinte(texte) {
    return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte));
  }
  // AES-256-CBC + signature HMAC-SHA256, meme methode que publier.ps1
  function dechiffrer(paquet, rappel) {
    if (!CLE) { rappel(new Error('cle absente')); return; }
    if (!window.crypto || !window.crypto.subtle) { rappel(new Error('chiffrement non pris en charge')); return; }
    var sub = window.crypto.subtle;
    var iv = base64VersOctets(paquet.iv), chiffre = base64VersOctets(paquet.donnees), mac = base64VersOctets(paquet.mac);
    Promise.all([empreinte('chiffrement:' + CLE), empreinte('signature:' + CLE)]).then(function (k) {
      return Promise.all([
        sub.importKey('raw', k[0], { name: 'AES-CBC' }, false, ['decrypt']),
        sub.importKey('raw', k[1], { name: 'HMAC', hash: { name: 'SHA-256' } }, false, ['verify'])
      ]);
    }).then(function (cles) {
      var signe = new Uint8Array(iv.length + chiffre.length);
      signe.set(iv); signe.set(chiffre, iv.length);
      return sub.verify('HMAC', cles[1], mac, signe).then(function (ok) {
        if (!ok) { throw new Error('cle incorrecte'); }
        return sub.decrypt({ name: 'AES-CBC', iv: iv }, cles[0], chiffre);
      });
    }).then(function (clair) {
      rappel(null, JSON.parse(new TextDecoder('utf-8').decode(clair)));
    }).catch(function (e) { rappel(e); });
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
      dechiffrer(donnees, function (e, clair) {
        var msg;
        if (!CLE) { msg = 'Clé de lecture absente : ouvre le lien de lien-tablette.txt sur l\'iPad'; }
        else if (e && e.message === 'cle incorrecte') {
          msg = 'Clé de lecture incorrecte (' + CLE.length + ' caractères reçus sur 24) : rouvre le lien de lien-tablette.txt';
        } else if (e) { msg = 'Lecture impossible : ' + e.message; }
        signaler('clé', !!e, msg);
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

  /* ---------- Courses ---------- */
  function afficherCourses(c) {
    var art = (c.articles || []).slice(0);
    art.sort(function (x, y) { return (x.fait ? 1 : 0) - (y.fait ? 1 : 0); });  // a acheter d'abord
    // 7 lignes tiennent dans le cadre ; au-dela, 2 colonnes (14 articles), puis "+ N autres"
    var deuxColonnes = art.length > 7, max = deuxColonnes ? 14 : 7;
    var place = art.length > max ? max - 1 : max;
    var html = '';
    for (var i = 0; i < art.length && i < place; i++) {
      html += '<li' + (art[i].fait ? ' class="fait"' : '') + '><span class="puce">•</span>' +
        echapper(art[i].nom) + '</li>';
    }
    if (art.length > place) { html += '<li class="vide">+ ' + (art.length - place) + ' autre(s)</li>'; }
    if (!html) { html = '<li class="vide">' + (c.erreur ? echapper(c.erreur) : 'Rien à acheter 🎉') + '</li>'; }
    $('courses').className = 'liste' + (deuxColonnes ? ' deux-colonnes' : '');
    $('courses').innerHTML = html;
  }

  /* ---------- Photos (fondu enchaine, change toutes les 15 s) ---------- */
  var photos = [], indexPhoto = 0, imageVisible = 'a';
  function afficherPhotos(p) {
    photos = p.photos || [];
    if (photos.length && !$('photo-a').getAttribute('src')) { $('photo-a').src = photos[0]; }
  }
  function photoSuivante() {
    if (photos.length < 2) { return; }
    indexPhoto = (indexPhoto + 1) % photos.length;
    var cachee = $(imageVisible === 'a' ? 'photo-b' : 'photo-a');
    var montree = $(imageVisible === 'a' ? 'photo-a' : 'photo-b');
    cachee.onload = function () {
      cachee.className = 'photo visible';
      montree.className = 'photo';
      imageVisible = (imageVisible === 'a') ? 'b' : 'a';
    };
    cachee.src = photos[indexPhoto];
  }

  /* ---------- Lumieres ---------- */
  var enAttente = false;
  function afficherLumieres(l) {
    var liste = l.lumieres || [];
    var html = '';
    for (var i = 0; i < liste.length; i++) {
      html += '<button class="lumiere' + (liste[i].allumee ? ' allumee' : '') + '" data-id="' +
        echapper(liste[i].id) + '">' + (liste[i].allumee ? '💡 ' : '') + echapper(liste[i].nom) + '</button>';
    }
    $('lumieres').innerHTML = html;
  }
  var lumieresChargees = false;
  function chargerLumieres() {
    if (enAttente || (STATIQUE && lumieresChargees)) { return; }  // en ligne : ne pas ecraser les bascules
    lumieresChargees = true;
    charger('lumieres', afficherLumieres);
  }

  /* ---------- Heure de la derniere publication par le PC ---------- */
  function afficherMaj(m) {
    $('maj').textContent = m.texte ? 'Mis à jour ' + m.texte : '';
  }
  $('lumieres').addEventListener('click', function (ev) {
    var b = ev.target;
    while (b && b !== this && !b.getAttribute('data-id')) { b = b.parentNode; }
    if (!b || b === this) { return; }
    if (STATIQUE) {  // version en ligne : simple bascule a l'ecran en attendant la vraie domotique
      var allumee = b.className.indexOf('allumee') < 0;
      b.className = 'lumiere' + (allumee ? ' allumee' : '');
      b.textContent = (allumee ? '💡 ' : '') + b.textContent.replace('💡 ', '');
      return;
    }
    b.className += ' attente';
    enAttente = true;
    appeler('POST', '/api/lumieres/' + encodeURIComponent(b.getAttribute('data-id')), function (err, donnees) {
      enAttente = false;
      signaler('lumières', !!err);
      if (!err) { afficherLumieres(donnees); } else { chargerLumieres(); }
    });
  });

  /* ---------- Demarrage et mises a jour automatiques ---------- */
  function chargerDonnees() {
    charger('meteo', afficherMeteoPubliee);
    charger('agenda', afficherAgenda);
    charger('courses', afficherCourses);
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
  chargerDonnees();
  chargerLumieres();
  setInterval(meteoDirecte, METEO_DIRECTE_MS);
  setInterval(chargerDonnees, RAFRAICHIR_DONNEES_MS);
  setInterval(chargerLumieres, RAFRAICHIR_LUMIERES_MS);
  setInterval(photoSuivante, DUREE_PHOTO_MS);
  setInterval(marquerAgenda, 60 * 1000);
})();
