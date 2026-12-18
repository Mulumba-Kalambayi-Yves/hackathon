# Intégration des constats de la BCC et déroulement

## 1. Les 7 problèmes relevés par la BCC, intégrés sans élargir le projet

Chaque problème devient **une fonction précise** d'un module existant. On n'ajoute aucun nouveau chantier.

| # | Problème relevé | Où il est traité | Fonction concrète |
|---|---|---|---|
| 1 | **Fraude interne et externe** | Agents 1 et 2 | Les deux menaces retenues (ATO, Insider), plus leur corrélation (scénario C1) |
| 2 | **Retard face aux attaques dopées à l'IA** | Agents 2, 3 et 4 | Le LLM ne décide jamais. Les actions sensibles exigent une validation humaine. Le simulateur teste la plateforme en continu |
| 3 | **Systèmes anciens, interfaces avec les partenaires peu protégées** | Passerelle | BankShield se **branche devant** le système central sans le modifier. Chaque partenaire a sa clé et sa limite de débit |
| 4 | **Identification des clients, lutte anti-blanchiment** | Agents 1 et 3 | Contrôle renforcé lors d'un changement de coordonnées. Les incidents sont exportables pour la conformité, qui décide d'un éventuel signalement |
| 5 | **Incidents de paiement mal suivis** | Journal d'audit, agents 3 et 4 | Registre des incidents structuré, infalsifiable (hash chaîné), exportable |
| 6 | **SIM swap et mobile money** | Agent 3 | Vérification d'un changement récent de SIM **avant** tout OTP par SMS. Sinon, passage par un autre canal |
| 7 | **Protection des consommateurs** | Agents 3 et 4, tableau de bord | Client prévenu de chaque blocage avec une raison claire, possibilité de contester. Chaque OTP rappelle : « Rawbank ne vous demandera jamais ce code » |

Les problèmes 4 et 7 sont traités **légèrement**. Les problèmes 1, 5 et 6 sont au cœur de la démo.

## 2. Déroulement

### Phase 0 — Apprentissage (avant la démo, puis chaque nuit)

L'historique (données fictives) passe dans l'agent 1 (détection), qui construit un **profil de référence** pour chaque client et chaque employé. Une tâche planifiée eve les recalcule chaque nuit.

### Phase 1 — Traitement d'un événement (temps réel)

```
 ① Entrée        Un client fait un virement / un employé modifie un compte
       ↓
 ② Passerelle    Format valide ? Limite de débit ? Données personnelles masquées
       ↓         ✗ → rejet (400 / 429) + trace dans le journal          [BCC 3]
 ③ Détection     Agent 1 : profil client ou profil employé
       ↓         → écart au profil : score 0–100 + raisons               [BCC 1]
 ④ Corrélation   Agent 2 : autres signaux sur le même compte,
       ↓         le même employé, la même période → niveau de menace     [BCC 1]
 ⑤ Décision      Règles fixes : ALLOW / STEP_UP_AUTH / HOLD / BLOCK
       ↓         (le LLM rédige seulement le résumé)                     [BCC 2]
 ⑥ Réponse       Agent 3 :
       ↓          • OTP → contrôle du SIM swap d'abord                   [BCC 6]
                  • HOLD → validation du superviseur
                  • BLOCK → action de protection + alerte
 ⑦ Explication   Agent 4 : rapport d'incident (quoi, pourquoi, actions, que faire)
       ↓
    Information   Client prévenu, raison claire, moyen de contester       [BCC 7]
       ↓
 ⑧ Traçabilité   Chaque étape écrite dans le journal chaîné              [BCC 5]
       ↓
 ⑨ Apprentissage OTP réussi ou contestation acceptée → profil mis à jour
```

### Phase 2 — Vie d'un incident

```
Ouvert → En attente (OTP ou superviseur) → Résolu (légitime / fraude confirmée) → Clos
                                                         ↓
                                Export : registre des incidents + dossier conformité   [BCC 4, 5]
```

### Phase 3 — Pilotage (tableau de bord)

Délai de détection, délai de réponse, taux de faux positifs, part des attaques arrêtées, incidents par gravité.

## 3. Exemple de bout en bout (fil rouge du pitch)

> **14 h 00.** Un employé change le numéro de téléphone du client Kabasele. Pour l'**agent 1** (profil employé), c'est un signal faible : le compte n'est pas dans son portefeuille.
> **14 h 05.** L'opérateur enregistre un **SIM swap** sur le nouveau numéro.
> **16 h 10.** Connexion depuis un nouvel appareil à Lubumbashi, virement de 4 800 USD vers un bénéficiaire inconnu. **Agent 1** (profil client) : score 62.
> **L'agent 2 relie les trois faits** : prise de contrôle avec un complice interne. Niveau **critique**, décision **BLOCK**.
> **L'agent 3** n'envoie **pas** d'OTP par SMS (SIM changée). Il bloque le virement, suspend la session de l'employé en attendant la sécurité, et prévient le client par un autre canal.
> **Le journal d'audit** enregistre tout. L'incident est prêt à être exporté.

Ce seul scénario mobilise les 4 agents et 5 des 7 problèmes relevés.

## Sources

- [BCC, rapport annuel 2021](https://resources.bcc.cd/publications/rapport-annuel/livre_rapport_annuel_2021_bcc_28_09_2023.pdf)
- [Bankable, mai 2026 : déclaration du gouverneur de la BCC](https://bankable.africa/en/news/1105-2914-drc-central-bank-warns-financial-sector-unprepared-for-ai-enabled-cyber-threats)
- [ENACT/ISS, fraude au SIM swap en RDC](https://issafrica.org/enactafrica/enact-observer/la-repression-insuffisante-aggrave-la-fraude-par-echange-de-cartes-sim-en-rdc)
- [AllAfrica, mise en garde de la BCC contre « Crédit Rapid »](https://fr.allafrica.com/stories/202611250475.html)
