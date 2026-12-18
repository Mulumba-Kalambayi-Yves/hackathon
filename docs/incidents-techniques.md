# Incidents techniques par problème relevé

Le rapport de la BCC nomme des **catégories de risques**, pas des incidents techniques détaillés. Les incidents ci-dessous sont des **incidents habituels** dans une banque, rattachés à chaque catégorie. Il faut les présenter comme des exemples, pas comme des faits tirés du rapport.

Légende : ✅ couvert par BankShield AI · 🟡 partiellement · ❌ hors périmètre

## 1. Fraude interne et externe
*Source : cartographie des risques de la BCC (rapport annuel 2021).*

| Incident technique | Ce qu'on voit dans les journaux | Couverture |
|---|---|---|
| Connexion avec des identifiants volés | Connexion réussie depuis un appareil ou un lieu inconnu | ✅ Agent 1 (clients) |
| Essais en masse d'identifiants volés (*credential stuffing*) | Nombreux échecs sur nombreux comptes depuis peu d'IP | ✅ Passerelle |
| Bruteforce du PIN (USSD, application) | Échecs de PIN répétés sur un compte | ✅ Passerelle + agent 1 |
| Virement frauduleux vers un nouveau bénéficiaire | Bénéficiaire ajouté puis virement immédiat, montant inhabituel | ✅ Agent 1 (clients) |
| Consultation de comptes sans motif par un employé | Volume anormal, comptes hors portefeuille | ✅ Agent 1 (employés) |
| Modification non autorisée de plafonds ou de coordonnées | `update_limit` / `update_phone` puis opération sur le même compte | ✅ Agents 1 + 2 |
| Auto-validation | Initiateur = validateur | ✅ Règle fixe |
| Export massif de données clients | Volume exporté très supérieur à l'habitude | ✅ Agent 1 (employés) |

## 2. Retard face aux attaques dopées à l'IA
*Source : déclaration du gouverneur de la BCC, mai 2026.*

| Incident technique | Ce qu'on voit | Couverture |
|---|---|---|
| Phishing personnalisé généré par IA | Hausse des connexions depuis des appareils nouveaux | 🟡 On détecte la connexion, pas l'e-mail |
| Injection de prompt dans un agent IA | Texte du type « ignore tes règles… » dans un champ libre | ✅ Texte traité comme donnée, le LLM ne décide pas |
| Recherche automatisée de failles d'API | Rafales sur des routes variées, beaucoup d'erreurs 4xx | ✅ Passerelle |
| Deepfake vocal au centre d'appels | Demande de changement de coordonnées | 🟡 Changement signalé, voix non analysée |

## 3. Systèmes anciens et interfaces peu protégées
*Source : chiffres de BCG pour l'Afrique, relayés par la presse (pas des chiffres de la BCC).*

| Incident technique | Ce qu'on voit | Couverture |
|---|---|---|
| Accès au compte d'un autre via l'API (*IDOR*) | `account_id` ≠ comptes de la session | ✅ Passerelle |
| Clé API d'un partenaire volée | Appels depuis une origine ou à un volume inhabituels | ✅ Passerelle |
| Données invalides envoyées | Montant négatif, devise inconnue | ✅ Validation du format |
| Faille connue non corrigée du système central | — | ❌ Gestion des vulnérabilités |
| Panne d'un système ancien | Délais dépassés | ❌ Continuité de service |

## 4. Identification des clients et lutte anti-blanchiment
*Source : évaluation du GABAC (18 recommandations prioritaires), rapport BCC 2021.*

| Incident technique | Ce qu'on voit | Couverture |
|---|---|---|
| Ouverture de compte avec une fausse identité | — | ❌ Contrôle à l'ouverture |
| Changement de coordonnées sans vérification | `update_phone` sans contrôle renforcé | ✅ Agents 1 + 3 |
| Comptes « mules » | Entrées et sorties rapides vers de nombreux bénéficiaires | 🟡 Signalé, l'analyse reste à la conformité |

## 5. Incidents de paiement mal suivis
*Source : centrale des incidents de paiement pas pleinement opérationnelle en 2021 (rapport BCC 2021).*

| Incident technique | Ce qu'on voit | Couverture |
|---|---|---|
| Incident non enregistré ou noté à la main | Trace absente ou incomplète | ✅ Registre automatique |
| Journal modifié après coup | Ligne changée sans trace | ✅ Hash chaîné |
| Impossible de reconstituer qui a fait quoi | Journaux éparpillés | ✅ Journal unique exportable |

## 6. SIM swap et mobile money
*Source : ENACT/ISS, 2025.*

| Incident technique | Ce qu'on voit | Couverture |
|---|---|---|
| SIM swap puis interception des OTP | SIM changée récemment + opération sensible | ✅ Agent 3 |
| Changement de numéro puis réinitialisation du mot de passe | `update_phone` → `reset_password` → virement | ✅ Agents 1 + 2 |
| Complicité d'un vendeur de SIM ou d'un employé | Modification interne + SIM swap sur le même client | ✅ Agent 2 (C1) |

## 7. Protection des consommateurs
*Source : mises en garde de la BCC (ex. « Crédit Rapid », novembre 2026).*

| Incident technique | Ce qu'on voit | Couverture |
|---|---|---|
| Client bloqué à tort sans explication | Faux positif non notifié | ✅ Agent 3 |
| OTP obtenu par un faux conseiller | OTP validé puis virement inhabituel | 🟡 Rappel dans l'OTP + surveillance par l'agent 1 |
| Fausse application non agréée | — | ❌ Veille et sensibilisation |

## À dire au jury

Les incidents ❌ sont des **limites assumées** : gestion des failles, continuité de service, contrôle à l'ouverture de compte, veille sur les fausses applications. Mieux vaut les citer soi-même.
