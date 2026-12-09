/* Horoscope du jour de la famille : textes originaux composes sur la tablette (pour le plaisir).
   Meme jour + meme signe = meme horoscope sur tous les appareils ; il change a minuit.
   ES5 uniquement (Safari 12). */
var Horoscope = (function () {
  'use strict';

  var SIGNES = [
    { nom: 'Taureau', symbole: '♉' },
    { nom: 'Cancer', symbole: '♋' },
    { nom: 'Balance', symbole: '♎' }
  ];

  // Debut de phrase : l'ambiance du jour (court)
  var AMBIANCES = [
    'Journée douce en famille.', 'Belle énergie ce matin.', 'Une surprise arrive.', 'Le soleil est avec toi.',
    'Ton charme fait mouche.', 'Petit coup de fatigue.', 'Idées en pagaille !', 'Un bon fou rire t\'attend.',
    'Une nouvelle te réjouit.', 'Ciel un peu nuageux.', 'Tout roule aujourd\'hui.', 'Ton intuition est au top.',
    'Journée pleine de rebonds.', 'Une rencontre sympa.', 'Envie de bouger !', 'Ambiance cocooning.',
    'Ta patience paie.', 'Un projet se débloque.', 'Le cœur est léger.', 'Petite tension passagère.',
    'Tu rayonnes.', 'Journée studieuse.', 'Un message inattendu.', 'Ta bonne humeur est contagieuse.',
    'Vent de nouveauté.', 'Calme et sérénité.'
  ];
  // Fin de phrase : le conseil (court)
  var CONSEILS = [
    'Offre-toi une pause.', 'Dis merci à quelqu\'un.', 'Ose demander de l\'aide.', 'Écoute avant de répondre.',
    'Range un tiroir, ça fait du bien.', 'Appelle un proche.', 'Couche-toi tôt.', 'Prends l\'air.',
    'Garde du temps pour toi.', 'Lance-toi !', 'Évite de tout vouloir contrôler.', 'Partage un bon goûter.',
    'Fais une liste, puis souris.', 'Un câlin règle tout.', 'Bois de l\'eau, beaucoup.', 'Note tes idées.',
    'Laisse couler les petits soucis.', 'Mets de la musique.', 'Complimente quelqu\'un.', 'Prends le temps de rire.',
    'Termine ce que tu as commencé.', 'Sois doux avec toi-même.', 'Cuisine ton plat préféré.', 'Ralentis un peu.'
  ];

  // Petit generateur pseudo-aleatoire a partir d'un texte (meme texte = memes tirages)
  function graine(texte) {
    var h = 2166136261;
    for (var i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return function () {
      h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0;
      return h / 4294967296;
    };
  }

  // Les trois signes du jour, sans phrase en double entre eux
  function duJour(date) {
    var cle = date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate();
    var prisA = {}, prisC = {}, res = [];
    for (var s = 0; s < SIGNES.length; s++) {
      var alea = graine(cle + SIGNES[s].nom);
      var a, c;
      do { a = Math.floor(alea() * AMBIANCES.length); } while (prisA[a]);
      do { c = Math.floor(alea() * CONSEILS.length); } while (prisC[c]);
      prisA[a] = prisC[c] = true;
      res.push({
        nom: SIGNES[s].nom, symbole: SIGNES[s].symbole,
        etoiles: 2 + Math.floor(alea() * 4),          // 2 a 5 etoiles
        texte: AMBIANCES[a] + ' ' + CONSEILS[c]
      });
    }
    return res;
  }

  return { duJour: duJour };
})();
