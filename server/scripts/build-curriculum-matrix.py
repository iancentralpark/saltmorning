#!/usr/bin/env python3
"""Build server/data/curriculum_matrix.json — 8-domain spiral nodes G1–G12."""
from __future__ import annotations

import json
from pathlib import Path

DOMAINS = {
    "SENT": "Sentence Architecture & Types",
    "POS": "Parts of Speech & Morphology",
    "NOUN": "Nouns, Pronouns & Agreement",
    "VERB": "Verbs, Tenses & Voice",
    "VBL": "Verbals",
    "REL": "Relatives & Clauses",
    "COND": "Conditionals & Subjunctive",
    "ADV": "Advanced Syntax & SAT Mechanics",
}

STAGE_BY_GRADE = {
    **{g: "INTRO" for g in (1, 2, 3)},
    **{g: "APP" for g in (4, 5, 6)},
    **{g: "EXP" for g in (7, 8, 9)},
    **{g: "SAT_MASTERY" for g in (10, 11, 12)},
}

# (domain_code, topic_slug, topic_name, sub_topic, keyword, nickname, formula, bad, good, warm_prompt, warm_a, warm_b, warm_ok)
# Exactly 32 nodes per grade → ≥30 unique study days.
CURRICULUM: dict[int, list[tuple]] = {}


def n(
    domain: str,
    slug: str,
    topic: str,
    sub: str,
    keyword: str,
    nick: str,
    formula: str,
    bad: str,
    good: str,
    wq: str,
    wa: str,
    wb: str,
    wok: str,
) -> tuple:
    return (domain, slug, topic, sub, keyword, nick, formula, bad, good, wq, wa, wb, wok)


CURRICULUM[1] = [
    n("SENT", "STATEMENT_PERIOD", "STATEMENTS", "Capital + period for telling sentences", "STATEMENT", "Telling sentences", "[ Capital ] + words + [ . ]", "the dog ran", "The dog ran.", "Pick the finished sentence:", "the cat sleeps", "The cat sleeps.", "The cat sleeps."),
    n("SENT", "QUESTION_MARK", "QUESTIONS", "Capital + question mark", "QUESTION", "Asking sentences", "[ Capital ] + words + [ ? ]", "where is my bag", "Where is my bag?", "Pick the question:", "Where is Sam?", "Where is Sam.", "Where is Sam?"),
    n("SENT", "EXCLAIM", "EXCLAMATIONS", "Capital + exclamation mark", "EXCLAIM", "Excited sentences", "[ Capital ] + words + [ ! ]", "wow that is big", "Wow, that is big!", "Pick the excited sentence:", "Look out!", "look out", "Look out!"),
    n("SENT", "WORD_ORDER", "WORD ORDER", "Who + Action order", "WORD ORDER", "Who then Action", "[ Who? ] + [ Action! ]", "Runs the dog.", "The dog runs.", "Pick correct order:", "The bird sings.", "Sings the bird.", "The bird sings."),
    n("POS", "NOUN_ID", "NOUNS", "People, places, things", "NOUN", "Naming words", "Naming word = Noun", "The run is happy.", "The dog is happy.", "Touch the naming word idea:", "The girl reads.", "Reads quickly.", "The girl reads."),
    n("POS", "VERB_ID", "VERBS", "Action words", "VERB", "Action words", "Action word = Verb", "The happy dog.", "The dog jumps.", "Pick the action sentence:", "The fish swims.", "The blue fish.", "The fish swims."),
    n("POS", "ADJ_ID", "ADJECTIVES", "Describing words before nouns", "ADJECTIVE", "Describer words", "[ Adj ] + [ Noun ]", "The ball red is big.", "The red ball is big.", "Pick smooth order:", "a blue sky", "a sky blue", "a blue sky"),
    n("POS", "PRONOUN_ID", "PRONOUNS", "I / you / he / she / it / we / they", "PRONOUN", "Name replacers", "[ Name ] → [ he / she / they ]", "Mia said Mia likes cake.", "Mia said she likes cake.", "Pick the replacer:", "Tom lost his bag.", "Tom lost Tom bag.", "Tom lost his bag."),
    n("NOUN", "PLURALS", "PLURAL NOUNS", "Add -s / -es for more than one", "PLURAL", "More than one", "Noun + -s / -es", "I see two cat.", "I see two cats.", "Pick plural:", "three books", "three book", "three books"),
    n("NOUN", "SUBJECT_PRONOUNS", "SUBJECT PRONOUNS", "I / he / she / we / they as Who", "SUBJECT PRONOUN", "Who pronouns", "[ I / He / She / We / They ] + Verb", "Him runs fast.", "He runs fast.", "Pick Who pronoun:", "She sings.", "Her sings.", "She sings."),
    n("NOUN", "A_AN", "A / AN", "a + consonant sound · an + vowel sound", "A / AN", "Little choosers", "[ a + consonant ] · [ an + vowel ]", "I eat a apple.", "I eat an apple.", "Pick correct:", "an egg", "a egg", "an egg"),
    n("NOUN", "THE_BASICS", "THE", "the for a known thing", "THE", "The known one", "the + known noun", "I see a moon tonight. (our moon)", "I see the moon tonight.", "Pick known-thing the:", "Open the door.", "Open a door. (this one)", "Open the door."),
    n("VERB", "BE_AM_IS_ARE", "BE VERBS", "am / is / are", "BE", "Am Is Are", "I am · He/She/It is · We/You/They are", "She are happy.", "She is happy.", "Pick match:", "They are ready.", "They is ready.", "They are ready."),
    n("VERB", "PRESENT_SIMPLE", "PRESENT SIMPLE", "Habits and facts now", "PRESENT", "Everyday actions", "[ Who ] + Verb (+ -s for he/she/it)", "She go to school.", "She goes to school.", "Pick correct -s:", "He plays soccer.", "He play soccer.", "He plays soccer."),
    n("VERB", "PAST_SIMPLE", "PAST SIMPLE", "Finished past with -ed / irregular", "PAST", "Yesterday actions", "[ Who ] + past verb", "Yesterday I walk home.", "Yesterday I walked home.", "Pick past:", "She ate lunch.", "She eat lunch yesterday.", "She ate lunch."),
    n("VERB", "FUTURE_WILL", "FUTURE WILL", "will + verb", "FUTURE", "Will plans", "[ will ] + Verb", "I will goes tomorrow.", "I will go tomorrow.", "Pick future:", "We will play.", "We will plays.", "We will play."),
    n("VERB", "PRESENT_PROGRESSIVE", "PRESENT PROGRESSIVE", "am/is/are + -ing", "PROGRESSIVE", "Happening now", "[ am/is/are ] + Verb-ing", "She is run now.", "She is running now.", "Pick now-action:", "They are singing.", "They are sing.", "They are singing."),
    n("VBL", "TO_VERB_WANT", "TO + VERB", "want / like / need + to + verb", "TO + VERB", "Want to buddy", "[ want/like/need ] + to + Verb", "I want go home.", "I want to go home.", "Pick to+verb:", "She likes to swim.", "She likes swim.", "She likes to swim."),
    n("VBL", "CAN_ABILITY", "CAN", "can + base verb", "CAN", "Ability word", "[ can ] + Verb", "She can sings.", "She can sing.", "Pick ability:", "I can jump.", "I can jumps.", "I can jump."),
    n("REL", "WHO_BASIC", "WHO", "who for people", "WHO", "People linker", "[ who ] + Action", "The girl which runs is fast.", "The girl who runs is fast.", "Pick who for people:", "the boy who smiles", "the boy which smiles", "the boy who smiles"),
    n("REL", "THAT_BASIC", "THAT", "that for things/animals", "THAT", "Thing linker", "[ that ] + Action", "The book who is red is mine.", "The book that is red is mine.", "Pick that for things:", "the dog that barks", "the dog who is a book", "the dog that barks"),
    n("COND", "IF_FIRST_LIGHT", "IF…WILL", "If + present, will + verb", "IF…WILL", "If-then future", "If + present, will + Verb", "If it rains, we stay home. (future plan)", "If it rains, we will stay home.", "Pick if-will:", "If I finish, I will play.", "If I will finish, I play.", "If I finish, I will play."),
    n("COND", "WHEN_TIME", "WHEN CLAUSES", "when + present for future time", "WHEN", "When-time", "When + present, will…", "When I will arrive, call me.", "When I arrive, call me.", "Pick when-present:", "When she comes, we eat.", "When she will come, we eat.", "When she comes, we eat."),
    n("ADV", "COMMA_LIST", "LIST COMMAS", "Commas between list items", "LIST COMMA", "List commas", "A, B, and C", "I like cats dogs and birds.", "I like cats, dogs, and birds.", "Pick listed commas:", "red, blue, and green", "red blue and green", "red, blue, and green"),
    n("ADV", "SPACING_CAPS", "CAPITAL NAMES", "Capitalize names and I", "CAPITAL NAME", "Name capitals", "Names + I → Capital", "i see sam.", "I see Sam.", "Pick capitals:", "I met Mia.", "i met mia.", "I met Mia."),
    n("ADV", "END_MARK_CHOICE", "END MARKS", "Choose . ? !", "END MARK", "End chooser", "Tell . · Ask ? · Wow !", "Where is Dad.", "Where is Dad?", "Pick asking mark:", "How old are you?", "How old are you.", "How old are you?"),
    n("SENT", "COMPLETE_CLAUSE", "COMPLETE IDEA", "Who + Action = complete idea", "CLAUSE", "Complete idea", "[ Who? ] + [ Action! ] = Complete Idea", "Running in the rain.", "We walked in the rain.", "Pick complete idea:", "The cat jumped.", "In the park.", "The cat jumped."),
    n("POS", "PREP_PLACE", "PREPOSITIONS", "in / on / under / at", "PREPOSITION", "Where words", "[ in/on/under/at ] + place", "The book is the table.", "The book is on the table.", "Pick where word:", "under the bed", "the bed under", "under the bed"),
    n("NOUN", "OBJECT_ME_US", "OBJECT PRONOUNS", "me / him / her / us / them after verb", "OBJECT PRONOUN", "After-verb pronouns", "Verb + [ me/him/her/us/them ]", "Mom helped I.", "Mom helped me.", "Pick object pronoun:", "Call them.", "Call they.", "Call them."),
    n("VERB", "DO_DOES", "DO / DOES", "Questions and helpers", "DO/DOES", "Do helpers", "Does + he/she/it · Do + I/you/we/they", "Does she likes pizza?", "Does she like pizza?", "Pick helper:", "Do they play?", "Does they play?", "Do they play?"),
    n("VERB", "HAVE_HAS", "HAVE / HAS", "Possession", "HAVE/HAS", "Have helpers", "He/She/It has · I/You/We/They have", "She have a cat.", "She has a cat.", "Pick possession:", "They have bikes.", "They has bikes.", "They have bikes."),
    n("ADV", "NO_RUNON", "NO RUN-ONS", "One idea per end mark", "RUN-ON", "Stop the smash", "Idea . Idea  (not smash)", "I ran I fell.", "I ran. I fell.", "Pick fixed:", "She smiled. He waved.", "She smiled he waved.", "She smiled. He waved."),
]

CURRICULUM[2] = [
    n("SENT", "TYPES_REVIEW", "SENTENCE TYPES", "Statement / question / command", "SENTENCE TYPE", "Three sentence jobs", ". ? ! and commands", "sit down.", "Sit down.", "Pick a command:", "Please sit down.", "please sit down?", "Please sit down."),
    n("SENT", "COMPOUND_AND", "AND JOIN", "Join two short ideas with and", "AND", "And joiner", "Idea + and + Idea", "I ran. And I jumped. (choppy)", "I ran and jumped.", "Pick joined:", "She sang and danced.", "She sang. And danced.", "She sang and danced."),
    n("SENT", "BUT_JOIN", "BUT JOIN", "Contrast with but", "BUT", "But contrast", "Idea + but + Idea", "I tired but I happy. (broken)", "I was tired, but I was happy.", "Pick but join:", "It rained, but we played.", "It rained but. We played.", "It rained, but we played."),
    n("SENT", "SO_JOIN", "SO JOIN", "Result with so", "SO", "So result", "Cause + so + Result", "It was hot so we swam.", "It was hot, so we swam.", "Pick so result:", "I studied, so I passed.", "I studied so. I passed.", "I studied, so I passed."),
    n("POS", "ADV_LY", "ADVERBS -LY", "How actions happen", "ADVERB", "How words", "Verb + [ -ly adverb ]", "She runs quick.", "She runs quickly.", "Pick -ly:", "He speaks softly.", "He speaks soft.", "He speaks softly."),
    n("POS", "ADJ_VS_ADV", "ADJ VS ADV", "Describe noun vs describe verb", "ADJ VS ADV", "Noun or action?", "Adj→Noun · Adv→Verb", "She is a carefully driver.", "She is a careful driver.", "Pick noun describer:", "a slow turtle", "a slowly turtle", "a slow turtle"),
    n("POS", "CONJ_AND_BUT_SO", "COORDINATING", "and / but / so jobs", "CONJUNCTION", "Joining words", "and · but · so", "I like tea coffee. (need and)", "I like tea and coffee.", "Pick joiner:", "cats and dogs", "cats dogs", "cats and dogs"),
    n("POS", "PREP_TIME", "TIME PREPS", "in / on / at for time", "TIME PREP", "When words", "in month · on day · at time", "We meet Monday morning.", "We meet on Monday morning.", "Pick time prep:", "at 3 o'clock", "in 3 o'clock", "at 3 o'clock"),
    n("NOUN", "POSSESSIVE_S", "POSSESSIVE 'S", "Owner + 's", "POSSESSIVE", "Owner mark", "Noun + 's + thing", "Tom bag is blue.", "Tom's bag is blue.", "Pick owner:", "Mia's book", "Mia book", "Mia's book"),
    n("NOUN", "THIS_THAT", "THIS / THAT", "Near vs far", "THIS/THAT", "Near or far", "this (near) · that (far)", "This stars are bright. (far sky)", "Those stars are bright.", "Pick near:", "This apple looks good.", "That apple in my hand? Wait—this.", "This apple looks good."),
    n("NOUN", "THESE_THOSE", "THESE / THOSE", "Plural near/far", "THESE/THOSE", "Plural pointers", "these (near) · those (far)", "These book are mine.", "These books are mine.", "Pick plural near:", "These shoes fit.", "This shoes fit.", "These shoes fit."),
    n("NOUN", "SOME_ANY", "SOME / ANY", "some in + · any in ?/-", "SOME/ANY", "Some or any", "some (+) · any (?/-)", "I don't have some milk.", "I don't have any milk.", "Pick any:", "Do you have any pencils?", "Do you have some pencils? (ok) / any better in ?", "Do you have any pencils?"),
    n("VERB", "PRESENT_S_REVIEW", "PRESENT -S", "He/She/It needs -s", "PRESENT -S", "Third-person -s", "He/She/It + Verb-s", "He play soccer.", "He plays soccer.", "Pick -s:", "She reads daily.", "She read daily.", "She reads daily."),
    n("VERB", "IRREGULAR_PAST", "IRREGULAR PAST", "go→went, eat→ate, see→saw", "IRREGULAR PAST", "Special pasts", "go→went · eat→ate · see→saw", "Yesterday I goed home.", "Yesterday I went home.", "Pick irregular:", "She saw a bird.", "She seed a bird.", "She saw a bird."),
    n("VERB", "WAS_WERE", "WAS / WERE", "Past of be", "WAS/WERE", "Past be", "I/he/she/it was · we/you/they were", "They was tired.", "They were tired.", "Pick were:", "We were late.", "We was late.", "We were late."),
    n("VERB", "GOING_TO", "GOING TO", "am/is/are + going to + verb", "GOING TO", "Plan future", "[ be ] + going to + Verb", "She is going to plays.", "She is going to play.", "Pick plan:", "I am going to study.", "I am going to studies.", "I am going to study."),
    n("VERB", "PAST_PROGRESSIVE", "PAST PROGRESSIVE", "was/were + -ing", "PAST PROGRESSIVE", "Was happening", "[ was/were ] + Verb-ing", "I was walk when it rained.", "I was walking when it rained.", "Pick was+-ing:", "They were laughing.", "They were laugh.", "They were laughing."),
    n("VBL", "LIKE_ING", "LIKE + -ING", "enjoy/like + gerund", "LIKE + -ING", "Enjoy -ing", "[ like/enjoy ] + Verb-ing", "I like swim.", "I like swimming.", "Pick -ing enjoy:", "She enjoys reading.", "She enjoys read.", "She enjoys reading."),
    n("VBL", "MUST_HAVE_TO", "MUST / HAVE TO", "Strong need", "MUST", "Must / have to", "must + Verb · have to + Verb", "You must to go.", "You must go.", "Pick must:", "We have to leave.", "We have to leaving.", "We have to leave."),
    n("REL", "WHO_WHICH", "WHO / WHICH", "who=people · which=things", "WHO/WHICH", "Who or which", "who→people · which→things", "The car who is red is mine.", "The car which is red is mine.", "Pick which for things:", "the house which is old", "the house who is old", "the house which is old"),
    n("REL", "WHERE_BASIC", "WHERE", "where for places", "WHERE", "Place linker", "place + where + clause", "This is the park which we play.", "This is the park where we play.", "Pick where:", "the school where I learn", "the school who I learn", "the school where I learn"),
    n("COND", "ZERO_COND", "ZERO CONDITIONAL", "If + present, present (facts)", "ZERO IF", "Always-true if", "If + present, present", "If you heat ice, it will melted. (fact)", "If you heat ice, it melts.", "Pick fact if:", "If you mix red and blue, you get purple.", "If you will mix red and blue, you get purple.", "If you mix red and blue, you get purple."),
    n("COND", "FIRST_COND", "FIRST CONDITIONAL", "If + present, will", "FIRST IF", "Real future if", "If + present, will + Verb", "If it will rain, we will cancel.", "If it rains, we will cancel.", "Pick first if:", "If she studies, she will pass.", "If she will study, she passes.", "If she studies, she will pass."),
    n("ADV", "APOSTROPHE_POSSESS", "APOSTROPHE", "Don't confuse plural and possessive", "APOSTROPHE", "Owner vs plural", "cats (many) · cat's (owner)", "The cats tail is long. (one cat)", "The cat's tail is long.", "Pick owner mark:", "the dog's bone", "the dogs bone (one dog)", "the dog's bone"),
    n("ADV", "COMMA_COMPOUND", "COMMA BEFORE BUT", "Comma before but/so in compounds", "COMPOUND COMMA", "Joiner comma", "Idea, but Idea", "I tried but I failed.", "I tried, but I failed.", "Pick comma+", "She ran, so she won.", "She ran so she won.", "She ran, so she won."),
    n("ADV", "QUOTES_BASIC", "QUOTATION MARKS", "Speaker words in quotes", "QUOTES", "Talk marks", '"…," said X.', "She said hello.", 'She said, "Hello."', "Pick quoted speech:", 'He said, "Hi."', "He said Hi.", 'He said, "Hi."'),
    n("SENT", "SUBJECT_PREDICATE", "SUBJECT + PREDICATE", "Name the two halves", "SUBJECT/PREDICATE", "Two halves", "[ Subject ] + [ Predicate ]", "Jumped over the fence. (no subject)", "The fox jumped over the fence.", "Pick full sentence:", "Birds fly south.", "Fly south.", "Birds fly south."),
    n("POS", "ARTICLE_REVIEW", "ARTICLES REVIEW", "a/an/the choices", "ARTICLES", "A An The", "a/an unknown · the known", "I saw an unicorn. (yoo sound)", "I saw a unicorn.", "Pick sound rule:", "a university", "an university", "a university"),
    n("NOUN", "COUNT_NONCOUNT_LIGHT", "COUNT BASICS", "a book vs some water", "COUNT", "Count or not", "a/an + count · some + noncount", "I need a water.", "I need some water.", "Pick noncount:", "some rice", "a rice", "some rice"),
    n("VERB", "DONT_DOESNT", "DON'T / DOESN'T", "Negatives", "NEGATIVE", "Don't helpers", "doesn't + base · don't + base", "She doesn't likes milk.", "She doesn't like milk.", "Pick negative:", "He doesn't eat meat.", "He doesn't eats meat.", "He doesn't eat meat."),
    n("VBL", "LET_MAKE", "LET / MAKE", "let/make + object + base verb", "LET/MAKE", "Let make pattern", "let/make + Object + Verb", "Mom let me to go.", "Mom let me go.", "Pick let pattern:", "They made us laugh.", "They made us to laugh.", "They made us laugh."),
    n("REL", "WHOSE_LIGHT", "WHOSE", "whose for possession", "WHOSE", "Whose owner", "whose + noun", "the girl who's bag is red (wrong)", "the girl whose bag is red", "Pick whose:", "the boy whose bike is new", "the boy who's bike is new", "the boy whose bike is new"),
]

# Grades 3–12: continue spiral — generate programmatically from outlines to keep file maintainable
def build_g3():
    return [
        n("SENT", "COMPOUND_FANBOYS", "FANBOYS INTRO", "for/and/nor/but/or/yet/so basics", "FANBOYS", "Seven joiners", "Idea, FANBOYS Idea", "I was tired I slept. (run-on)", "I was tired, so I slept.", "Pick FANBOYS join:", "She studied, and she passed.", "She studied she passed.", "She studied, and she passed."),
        n("SENT", "COMPLEX_BECAUSE", "BECAUSE CLAUSES", "because for reason", "BECAUSE", "Reason linker", "Main + because + reason", "Because I was hungry. (fragment)", "I ate because I was hungry.", "Pick complete:", "We left because it rained.", "Because it rained.", "We left because it rained."),
        n("SENT", "COMPLEX_WHEN", "WHEN CLAUSES", "when as time subordinators", "WHEN CLAUSE", "When subordinators", "When + clause, main", "When I arrived. He smiled.", "When I arrived, he smiled.", "Pick complex:", "When she called, I answered.", "When she called.", "When she called, I answered."),
        n("SENT", "FRAGMENT_FIX", "FRAGMENTS", "Fix missing Who or Action", "FRAGMENT", "Fix fragments", "Need Who + Action", "After the game.", "We celebrated after the game.", "Pick sentence:", "Because we won, we cheered.", "Because we won.", "Because we won, we cheered."),
        n("POS", "SUFFIX_ER_EST", "COMPARATIVES", "-er / -est and more/most", "COMPARATIVE", "Compare words", "Adj-er · the Adj-est", "She is more taller than me.", "She is taller than me.", "Pick comparative:", "This book is longer.", "This book is more longer.", "This book is longer."),
        n("POS", "NOUN_VERB_SWITCH", "WORD JOBS", "Same word, different job", "WORD JOB", "Job switch", "Context picks POS", "I will book a room. (verb)", "Please open the book. (noun)", "Which uses book as noun?", "Read the book.", "Please book seats.", "Read the book."),
        n("POS", "PREP_PHRASE", "PREP PHRASES", "prep + noun as chunk", "PREP PHRASE", "Chunk with prep", "[ Prep ] + [ Noun phrase ]", "We sat the bench.", "We sat on the bench.", "Pick prep phrase:", "under the bridge", "the bridge under", "under the bridge"),
        n("POS", "DET_MANY_MUCH", "MANY / MUCH", "many count · much noncount", "MANY/MUCH", "Many or much", "many + count · much + noncount", "How much apples?", "How many apples?", "Pick many:", "many friends", "much friends", "many friends"),
        n("NOUN", "INDEFINITE_SOMEONE", "INDEFINITE PRONOUNS", "someone / anyone / everyone", "INDEFINITE", "Someone words", "someone/anyone + singular verb", "Everyone are ready.", "Everyone is ready.", "Pick agreement:", "Someone is calling.", "Someone are calling.", "Someone is calling."),
        n("NOUN", "REFLEXIVE_SELF", "REFLEXIVES", "myself / yourself / themselves", "REFLEXIVE", "Self pronouns", "Verb + myself/yourself…", "He hurt hisself.", "He hurt himself.", "Pick reflexive:", "She taught herself.", "She taught herselfs.", "She taught herself."),
        n("NOUN", "SUBJECT_OBJECT_REVIEW", "CASE REVIEW", "I vs me · he vs him", "CASE", "Subject or object", "Who form vs after-verb form", "Her and I went. / Me and her went.", "She and I went.", "Pick subject case:", "He and I arrived.", "Him and me arrived.", "He and I arrived."),
        n("NOUN", "AGREEMENT_BASIC", "PRONOUN AGREEMENT", "Match number", "AGREEMENT", "Match number", "Plural noun → they", "Each student must bring their pencil. (formal G3: his or her / their emerging)", "Each student must bring a pencil.", "Pick clear:", "The kids finished their work.", "The kids finished his work.", "The kids finished their work."),
        n("VERB", "PRESENT_PERFECT_LIGHT", "PRESENT PERFECT INTRO", "have/has + p.p. for experience", "PRESENT PERFECT", "Bridge past→now", "[ have/has ] + p.p.", "I visited Paris twice in my life. (experience better with have)", "I have visited Paris twice!", "Pick experience:", "She has seen the Northern Lights.", "She saw the Northern Lights yesterday.", "She has seen the Northern Lights."),
        n("VERB", "PRESENT_PERFECT_YET", "YET / ALREADY", "yet in ?/- · already in +", "YET/ALREADY", "Yet already", "already (+) · yet (?/-)", "I have yet finished.", "I have already finished.", "Pick already:", "We have already eaten.", "We have yet eaten. (+)", "We have already eaten."),
        n("VERB", "SINCE_FOR", "SINCE / FOR", "since point · for duration", "SINCE/FOR", "Since or for", "since + point · for + length", "I have lived here since three years.", "I have lived here for three years.", "Pick for duration:", "for two hours", "since two hours", "for two hours"),
        n("VERB", "PASSIVE_LIGHT", "PASSIVE INTRO", "be + p.p.", "PASSIVE", "Be + p.p.", "[ be ] + p.p.", "The cake ate by Sam.", "The cake was eaten by Sam.", "Pick passive:", "The window was broken.", "The window broke by someone. (active unclear)", "The window was broken."),
        n("VERB", "MODAL_SHOULD", "SHOULD", "advice", "SHOULD", "Advice modal", "should + Verb", "You should to rest.", "You should rest.", "Pick should:", "You should drink water.", "You should drinking water.", "You should drink water."),
        n("VBL", "INFINITIVE_PURPOSE", "INFINITIVE PURPOSE", "to + verb = why", "TO PURPOSE", "Purpose to", "Main + to + Verb (why)", "I went store buy milk.", "I went to the store to buy milk.", "Pick purpose to:", "She called to ask a question.", "She called for ask a question.", "She called to ask a question."),
        n("VBL", "GERUND_SUBJECT", "GERUND SUBJECT", "-ing as Who", "GERUND", " -ing as noun", "Verb-ing + Verb", "Swim is fun.", "Swimming is fun.", "Pick gerund subject:", "Reading helps you learn.", "Read helps you learn.", "Reading helps you learn."),
        n("VBL", "STOP_TO_VS_ING", "STOP TO / -ING", "stop to vs stop -ing (intro)", "STOP PATTERN", "Stop patterns", "stop + -ing (quit) · stop + to (purpose)", "He stopped to smoking.", "He stopped smoking.", "Pick quit habit:", "She stopped eating candy.", "She stopped to eating candy.", "She stopped eating candy."),
        n("REL", "THAT_WHO_WHICH", "RELATIVE CHOICE", "that/who/which choice", "RELATIVE", "Relative pick", "who people · which things · that both", "The teacher which helped me was kind.", "The teacher who helped me was kind.", "Pick who:", "the nurse who smiled", "the nurse which smiled", "the nurse who smiled"),
        n("REL", "OMIT_OBJECT_REL", "OBJECT RELATIVE", "omit that/whom in object relatives (intro)", "OBJECT RELATIVE", "Object relative", "The book (that) I read…", "The book that I read it was long.", "The book that I read was long.", "Pick clean:", "The movie I saw was funny.", "The movie I saw it was funny.", "The movie I saw was funny."),
        n("COND", "FIRST_REVIEW", "FIRST CONDITIONAL", "If present, will", "FIRST IF", "Real if", "If + present, will", "If she will come, we start.", "If she comes, we will start.", "Pick:", "If it snows, school will close.", "If it will snow, school closes.", "If it snows, school will close."),
        n("COND", "UNLESS", "UNLESS", "unless = if not", "UNLESS", "Unless", "unless + present", "Unless you will hurry, we will late.", "Unless you hurry, we will be late.", "Pick unless:", "Unless it rains, we play outside.", "Unless it will rain, we play.", "Unless it rains, we play outside."),
        n("ADV", "COMMA_INTRO", "INTRO COMMA", "Comma after opener", "INTRO COMMA", "Opener comma", "Opener, main clause", "After lunch we played.", "After lunch, we played.", "Pick comma:", "In the morning, we ran.", "In the morning we ran.", "In the morning, we ran."),
        n("ADV", "COMMA_SERIES", "SERIES COMMA", "Oxford list clarity", "SERIES", "List clarity", "A, B, and C", "I packed socks shoes and hats.", "I packed socks, shoes, and hats.", "Pick series:", "pens, pencils, and erasers", "pens pencils and erasers", "pens, pencils, and erasers"),
        n("ADV", "SUBJECT_VERB_NEAR", "NEAR AGREEMENT", "Verb matches nearer subject basics", "SVA", "Near match", "Who near verb → match", "The box of toys are open.", "The box of toys is open.", "Pick head noun:", "The bouquet of roses is lovely.", "The bouquet of roses are lovely.", "The bouquet of roses is lovely."),
        n("SENT", "SIMPLE_VS_COMPOUND", "SIMPLE VS COMPOUND", "One clause vs FANBOYS", "SIMPLE/COMPOUND", "Count the ideas", "1 clause=simple · 2+FANBOYS=compound", "I smiled and waved. (compound)", "I smiled. (simple)", "Which is simple?", "Birds sing.", "Birds sing and fly.", "Birds sing."),
        n("POS", "ARTICLE_THE_UNIQUE", "THE UNIQUE", "the for unique nouns", "THE UNIQUE", "One-of-a-kind the", "the sun / the moon", "A sun is bright today.", "The sun is bright today.", "Pick the:", "The Earth orbits the Sun.", "An Earth orbits a Sun.", "The Earth orbits the Sun."),
        n("NOUN", "DEMONSTRATIVES", "DEMONSTRATIVES", "this/that/these/those agreement", "DEMONSTRATIVE", "Pointer agreement", "this/that + singular · these/those + plural", "These pencil is sharp.", "This pencil is sharp.", "Pick match:", "Those books are heavy.", "That books are heavy.", "Those books are heavy."),
        n("VERB", "USED_TO_LIGHT", "USED TO", "past habits", "USED TO", "Old habits", "used to + Verb", "I used to playing soccer.", "I used to play soccer.", "Pick used to:", "She used to live here.", "She used to living here.", "She used to live here."),
        n("VBL", "NEED_TO", "NEED TO", "need + to + verb", "NEED TO", "Need to", "need + to + Verb", "We need finish now.", "We need to finish now.", "Pick need to:", "I need to rest.", "I need resting now. (different)", "I need to rest."),
    ]


CURRICULUM[3] = build_g3()


def stage_for(g: int) -> str:
    return STAGE_BY_GRADE[g]


def card_from_tuple(t: tuple) -> dict:
    (
        _dom,
        _slug,
        topic,
        sub,
        keyword,
        nick,
        formula,
        bad,
        good,
        wq,
        wa,
        wb,
        wok,
    ) = t
    fl = (formula or "").lower()
    bad_label, good_label = "Not this", "Do this"
    if "+ noun" in fl:
        bad_label, good_label = "Need a noun", "Prep + noun"
    elif "who?" in fl or "complete idea" in fl:
        bad_label, good_label = "Missing Who/Subject", "Complete!"

    return {
        "target_keyword": keyword,
        "nickname": nick,
        "formula": formula,
        "catchy_title": f"⚡ {topic.title() if topic != topic.upper() else topic}!",
        "rule_formula": formula,
        "bad_label": bad_label,
        "bad_example": bad,
        "good_label": good_label,
        "good_example": good,
        "warmup": {
            "prompt": wq,
            "question": wq,
            "option_a": wa,
            "option_b": wb,
            "options": [wa, wb],
            "correct_answer": wok,
        },
    }


def node_from(grade: int, t: tuple) -> dict:
    domain_code, slug, topic, sub, *_rest = t
    node_id = f"G{grade:02d}_{domain_code}_{slug}"
    return {
        "node_id": node_id,
        "grade_level": grade,
        "domain": DOMAINS[domain_code],
        "domain_code": domain_code,
        "topic_name": topic,
        "sub_topic": sub,
        "spiral_stage": stage_for(grade),
        "concept_card": card_from_tuple(t),
    }


def expand_higher_grades() -> None:
    """G4–G12: spiral deepen / retire basics / add SAT traps — 32 nodes each."""
    # Base templates keyed by grade focus; clone and adjust wording.
    g4 = [
        n("SENT", "COMPLEX_ALTHOUGH", "ALTHOUGH", "although contrast clauses", "ALTHOUGH", "Although contrast", "Although + clause, main", "Although tired. I worked.", "Although I was tired, I worked.", "Pick complete:", "Although it rained, we hiked.", "Although it rained.", "Although it rained, we hiked."),
        n("SENT", "COMPOUND_COMPLEX_LIGHT", "COMPOUND-COMPLEX INTRO", "FANBOYS + subordinators", "COMPOUND-COMPLEX", "Two joiners", "subordinator + FANBOYS", "I left because I was late and bus gone.", "I left because I was late, and the bus was gone.", "Pick clearer:", "When I arrived, she waved, and I smiled.", "When I arrived she waved and I smiled.", "When I arrived, she waved, and I smiled."),
        n("SENT", "RELATIVE_EMBED", "EMBEDDED RELATIVES", "Relative clause inside sentence", "EMBEDDED RELATIVE", "Inside relative", "Noun + who/that + clause", "The boy won lives here who.", "The boy who won lives here.", "Pick embedded:", "The dog that barked ran away.", "The dog barked that ran away.", "The dog that barked ran away."),
        n("SENT", "CLAUSE_TYPES", "CLAUSE TYPES", "Independent vs dependent", "CLAUSE TYPE", "Independent?", "Independent can stand alone", "Because she studied. (dependent)", "She studied hard.", "Pick independent:", "The sun set.", "When the sun set.", "The sun set."),
        n("POS", "SUFFIX_ION_MENT", "SUFFIX SHIFTS", "act→action · agree→agreement", "SUFFIX", "Word builders", "Verb + suffix → Noun", "Her decide was final.", "Her decision was final.", "Pick noun form:", "His arrival surprised us.", "His arrive surprised us.", "His arrival surprised us."),
        n("POS", "ADJ_ADV_TRAP", "ADJ/ADV TRAPS", "good/well · bad/badly", "GOOD/WELL", "Good or well", "good→noun · well→verb", "She sings good.", "She sings well.", "Pick well:", "He did well.", "He did good on the test. (informal)", "He did well."),
        n("POS", "PREP_COLLLOCATION", "PREP COLLOCATIONS", "interested in · good at · depend on", "COLLOCATION", "Fixed preps", "Adj/Verb + fixed prep", "She is interested on science.", "She is interested in science.", "Pick in:", "good at math", "good on math", "good at math"),
        n("POS", "DETERMINERS_EACH", "EACH / EVERY", "singular agreement", "EACH/EVERY", "Each every", "each/every + singular", "Each of the students are ready.", "Each of the students is ready.", "Pick singular:", "Every child needs sleep.", "Every child need sleep.", "Every child needs sleep."),
        n("NOUN", "INDEFINITE_NONE", "NONE / ALL", "none of / all of agreement intro", "NONE/ALL", "None all", "none of + plural often plural verb (varies) · careful", "None of the milk are left.", "None of the milk is left.", "Pick noncount none:", "None of the water is clean.", "None of the water are clean.", "None of the water is clean."),
        n("NOUN", "ANTECEDENT_BASIC", "ANTECEDENT MATCH", "Pronoun → clear noun", "ANTECEDENT", "Clear reference", "Pronoun needs clear noun", "When Sam met Leo, he smiled. (who?)", "When Sam met Leo, Sam smiled.", "Pick clear:", "Maya told Priya that Maya would help.", "Maya told Priya that she would help. (ambiguous)", "Maya told Priya that Maya would help."),
        n("NOUN", "WHO_WHOM_LIGHT", "WHO / WHOM INTRO", "who subject · whom object (formal)", "WHO/WHOM", "Who or whom", "who=subject · whom=object", "Whom called you?", "Who called you?", "Pick subject who:", "Who won the race?", "Whom won the race?", "Who won the race?"),
        n("NOUN", "SVA_COMPOUND", "COMPOUND SUBJECTS", "A and B → plural", "SVA AND", "And = plural", "A and B + plural verb", "Peanut butter and jelly is my favorites. (as two)", "Peanut butter and jelly are my favorites.", "Pick plural:", "My brother and sister are here.", "My brother and sister is here.", "My brother and sister are here."),
        n("VERB", "PRESENT_PERFECT_INTRO", "PRESENT PERFECT", "Experience & completion (have/has + p.p.)", "PRESENT PERFECT", "The Bridge from Past to Now", "[ have / has ] + [ Past Participle (p.p.) ]", "I visited Paris twice in my life. (Vague past)", "I have visited Paris twice! ⭕", "Pick the sentence showing experience:", "She has seen the Northern Lights.", "She saw the Northern Lights yesterday.", "She has seen the Northern Lights."),
        n("VERB", "PAST_PERFECT_LIGHT", "PAST PERFECT INTRO", "had + p.p. for earlier past", "PAST PERFECT", "Earlier past", "[ had ] + p.p.", "I realized I forgot my keys. (order unclear)", "I realized I had forgotten my keys.", "Pick earlier past:", "She had left before we arrived.", "She left before we had arrived. (swap)", "She had left before we arrived."),
        n("VERB", "PASSIVE_BY", "PASSIVE WITH BY", "Focus on receiver", "PASSIVE BY", "By-agent", "be + p.p. (+ by agent)", "The letter wrote by Anna.", "The letter was written by Anna.", "Pick passive:", "The song was sung by the choir.", "The song sang by the choir.", "The song was sung by the choir."),
        n("VERB", "FUTURE_PERFECT_LIGHT", "FUTURE PERFECT INTRO", "will have + p.p. + by", "FUTURE PERFECT", "By-time future", "will have + p.p. + by…", "By Friday I finish the book.", "By Friday I will have finished the book.", "Pick by-time:", "By noon we will have left.", "By noon we leave already.", "By noon we will have left."),
        n("VERB", "SEQUENCE_LIGHT", "TENSE SEQUENCE INTRO", "Keep time logic", "TENSE SEQUENCE", "Time logic", "Match tense to time", "She said she is tired yesterday.", "She said she was tired yesterday.", "Pick sequence:", "He promised he would help.", "He promised he will help yesterday.", "He promised he would help."),
        n("VBL", "INFINITIVE_3_USES", "INFINITIVES 3 USES", "noun / adj / adv uses of to-verb", "INFINITIVE USES", "Three to-jobs", "to-Verb as noun/adj/adv", "I to swim like.", "I like to swim.", "Pick infinitive noun-ish:", "To err is human.", "Err to is human.", "To err is human."),
        n("VBL", "GERUND_VS_INF", "GERUND VS INFINITIVE", "verb lists: enjoy+-ing · decide+to", "GERUND/INF", "Pattern lists", "enjoy + -ing · decide + to", "She decided going.", "She decided to go.", "Pick decide+to:", "They decided to wait.", "They decided waiting.", "They decided to wait."),
        n("VBL", "PARTICIPLE_ADJ", "PARTICIPLE ADJECTIVES", "bored vs boring", "PARTICIPLE ADJ", "Bored or boring", "-ed = feeling · -ing = causing", "I am boring in class. (wrong sense)", "I am bored in class.", "Pick feeling -ed:", "The movie was boring.", "I felt boring. (person)", "The movie was boring."),
        n("REL", "RELATIVE_ADVERB", "RELATIVE ADVERBS", "where / when / why", "RELATIVE ADV", "Where when why", "place where · time when · reason why", "This is the day which we met.", "This is the day when we met.", "Pick when:", "the year when I moved", "the year which I moved", "the year when I moved"),
        n("REL", "WHAT_NOMINAL", "NOMINAL WHAT", "what = the thing that", "NOMINAL WHAT", "What clause", "what + clause = noun", "I believe what he said it.", "I believe what he said.", "Pick nominal what:", "What she needs is rest.", "What she needs it is rest.", "What she needs is rest."),
        n("REL", "PREP_WHOM_LIGHT", "PREP + WHOM", "formal to whom / with which", "PREP+WHOM", "Prep relatives", "prep + whom/which", "The friend which I spoke to…", "The friend to whom I spoke…", "Pick formal:", "the person with whom I spoke", "the person who I spoke with him", "the person with whom I spoke"),
        n("COND", "SECOND_COND", "SECOND CONDITIONAL", "If + past, would", "SECOND IF", "Unreal now", "If + past, would + Verb", "If I am you, I would apologize.", "If I were you, I would apologize.", "Pick unreal:", "If she had time, she would travel.", "If she has time, she would travel.", "If she had time, she would travel."),
        n("COND", "WISH_PAST", "WISH", "wish + past for now unreal", "WISH", "Wish unreal", "wish + past", "I wish I have a bike.", "I wish I had a bike.", "Pick wish:", "I wish I knew the answer.", "I wish I know the answer.", "I wish I knew the answer."),
        n("ADV", "SEMICOLON_INTRO", "SEMICOLON INTRO", "link related independents", "SEMICOLON", "Semicolon link", "Independent ; Independent", "I finished my homework, I went outside. (comma splice)", "I finished my homework; I went outside.", "Pick semicolon:", "She studied hard; she passed.", "She studied hard, she passed.", "She studied hard; she passed."),
        n("ADV", "COLON_LIST", "COLON LISTS", "introducing a list", "COLON", "Colon intro", "Independent: list", "I need: milk eggs bread. (ok) better complete intro", "I need three things: milk, eggs, and bread.", "Pick colon:", "Bring these: tape, scissors, and glue.", "Bring these, tape scissors and glue.", "Bring these: tape, scissors, and glue."),
        n("ADV", "SVA_DISTANCE", "SVA ACROSS PHRASES", "Ignore middle modifiers", "SVA DISTANCE", "Skip the middle", "Head noun ↔ verb", "The teacher, along with the students, are ready.", "The teacher, along with the students, is ready.", "Pick head match:", "The box of pencils is missing.", "The box of pencils are missing.", "The box of pencils is missing."),
        n("ADV", "PARALLEL_BASIC", "PARALLEL LISTS", "same form in lists", "PARALLEL", "Keep forms equal", "X, Y, and Z same form", "She likes hiking, to swim, and bikes.", "She likes hiking, swimming, and biking.", "Pick parallel:", "to read, to write, and to draw", "to read, writing, and draw", "to read, to write, and to draw"),
        n("VERB", "PRESENT_PERFECT_CONT", "PRESENT PERFECT CONTINUOUS", "have been + -ing", "PERFECT CONTINUOUS", "Have been -ing", "have/has been + Verb-ing", "I have been wait for an hour.", "I have been waiting for an hour.", "Pick:", "They have been practicing.", "They have been practice.", "They have been practicing."),
        n("VBL", "TOO_ADJ_TO", "TOO…TO", "too + adj + to + verb", "TOO…TO", "Too to", "too + Adj + to + Verb", "The box is too heavy for lift.", "The box is too heavy to lift.", "Pick too…to:", "She is too young to drive.", "She is too young for drive.", "She is too young to drive."),
        n("REL", "NONRESTRICTIVE_COMMA", "NONRESTRICTIVE", "extra info commas with which", "NONRESTRICTIVE", "Extra-info which", ", which …,", "My bike which is red is fast. (needed?)", "My bike, which is red, is fast.", "Pick nonrestrictive commas:", "Paris, which is in France, is beautiful.", "Paris which is in France is beautiful.", "Paris, which is in France, is beautiful."),
    ]
    CURRICULUM[4] = g4

    def morph(nodes: list, grade: int, tag: str, tweaks: dict | None = None) -> list:
        """Copy nodes with new slugs/grades; optional topic suffix for spiral deepening."""
        out = []
        for t in nodes:
            dom, slug, topic, sub, kw, nick, formula, bad, good, wq, wa, wb, wok = t
            slug2 = f"{slug}_{tag}" if tag else slug
            sub2 = sub
            if tweaks and slug in tweaks:
                topic, sub2, kw, nick, formula, bad, good, wq, wa, wb, wok = tweaks[slug]
            out.append(n(dom, slug2[:40], topic, sub2, kw, nick, formula, bad, good, wq, wa, wb, wok))
        # Ensure 32
        while len(out) < 32:
            base = nodes[len(out) % len(nodes)]
            dom, slug, topic, sub, kw, nick, formula, bad, good, wq, wa, wb, wok = base
            out.append(n(dom, f"{slug}_X{len(out)}", topic, sub + f" (G{grade} spiral)", kw, nick, formula, bad, good, wq, wa, wb, wok))
        return out[:32]

    # G5–G6 deepen APP
    CURRICULUM[5] = morph(
        g4,
        5,
        "G5",
        {
            "PRESENT_PERFECT_INTRO": (
                "PRESENT PERFECT",
                "Result now from past action",
                "PRESENT PERFECT",
                "Result bridge",
                "[ have/has ] + p.p.",
                "I lost my keys. (past only)",
                "I have lost my keys! (still true now)",
                "Pick result-now:",
                "She has broken her arm.",
                "She broke her arm in 2010 and healed.",
                "She has broken her arm.",
            )
        },
    )
    CURRICULUM[6] = morph(
        g4,
        6,
        "G6",
        {
            "PASSIVE_BY": (
                "PASSIVE VOICE",
                "When agent is unknown/unimportant",
                "PASSIVE",
                "Hide the agent",
                "be + p.p.",
                "Someone stole my bike.",
                "My bike was stolen.",
                "Pick focus-receiver:",
                "The window was broken last night.",
                "Someone the window broke.",
                "The window was broken last night.",
            )
        },
    )

    g7 = [
        n("SENT", "INVERSION_NEG", "NEGATIVE INVERSION", "Never / Rarely + auxiliary inversion", "INVERSION", "Negative front", "Never + aux + subject", "Never I have seen this.", "Never have I seen this.", "Pick inversion:", "Rarely do we agree.", "Rarely we do agree.", "Rarely do we agree."),
        n("SENT", "PARTICIPLE_CLAUSE", "PARTICIPLE CLAUSES", "Walking down the street, …", "PARTICIPLE CLAUSE", " -ing opener", "Verb-ing …, main clause", "Walking to school, the rain started. (dangler)", "Walking to school, I felt rain.", "Pick dangling-free:", "Opening the door, she saw a cat.", "Opening the door, a cat appeared.", "Opening the door, she saw a cat."),
        n("SENT", "ABSOLUTE_LIGHT", "ABSOLUTE PHRASE INTRO", "Noun + participle aside", "ABSOLUTE", "Aside phrase", "Noun + -ing/-ed, main", "The weather was cold we stayed in.", "The weather being cold, we stayed in.", "Pick absolute-ish:", "Her work finished, she left.", "Her work finished she left.", "Her work finished, she left."),
        n("SENT", "SAT_FRAGMENT", "ACADEMIC FRAGMENTS", "Dependent clause left alone", "FRAGMENT TRAP", "No lone dependent", "Dependent needs main", "Although the data were clear.", "Although the data were clear, the claim failed.", "Pick complete:", "Because funding ended, the lab closed.", "Because funding ended.", "Because funding ended, the lab closed."),
        n("POS", "CONTEXT_POS_SHIFT", "CONTEXTUAL POS", "Same word, role shifts", "POS SHIFT", "Role by context", "Context decides POS", "Please present the present. (verb/noun)", "Please present the award.", "Which is verb present?", "They present findings today.", "a birthday present", "They present findings today."),
        n("POS", "PARALLEL_POS", "PARALLEL POS", "Keep word class parallel", "PARALLEL POS", "Same word class", "Adj, Adj, and Adj", "She is smart, kindness, and brave.", "She is smart, kind, and brave.", "Pick parallel adj:", "quick, precise, and accurate", "quick, precise, and accuracy", "quick, precise, and accurate"),
        n("POS", "DICT_AFFECT_EFFECT", "AFFECT / EFFECT", "affect verb · effect noun", "AFFECT/EFFECT", "Affect effect", "affect=verb · effect=noun", "The news effected her.", "The news affected her.", "Pick verb affect:", "Stress can affect sleep.", "Stress can effect sleep.", "Stress can affect sleep."),
        n("POS", "PREP_IDIOM_ADV", "ADVANCED PREPS", "in spite of · due to · according to", "ADV PREP", "Prep + Noun", "in spite of / due to / according to + noun", "In spite of he was tired, he worked.", "In spite of his tiredness, he worked.", "Pick the noun phrase:", "in spite of the rain", "in spite of it rained", "in spite of the rain"),
        n("NOUN", "AMB_PRONOUN", "AMBIGUOUS PRONOUNS", "Unclear he/she/they", "AMBIGUOUS PRONOUN", "Clear the they", "Pronoun → one clear noun", "Jenna texted Sara after she left. (who?)", "After Jenna left, she texted Sara.", "Pick clearer:", "After the coach spoke, the team cheered.", "When the coach met the captain, he smiled.", "After the coach spoke, the team cheered."),
        n("NOUN", "SVA_OR_NOR", "OR / NOR AGREEMENT", " nearer noun rule", "OR/NOR SVA", "Nearer noun", "A or B → verb matches B", "Neither the teacher nor the students is ready. (students nearer)", "Neither the teacher nor the students are ready.", "Pick nearer:", "Either the players or the coach is late.", "Either the players or the coach are late.", "Either the players or the coach is late."),
        n("NOUN", "INDEFINITE_SING", "INDEFINITE SINGULAR", "each/everybody singular", "INDEFINITE SVA", "Singular indefinites", "everybody + singular", "Everybody have a seat.", "Everybody has a seat.", "Pick:", "Each of the answers is correct.", "Each of the answers are correct.", "Each of the answers is correct."),
        n("NOUN", "WHO_WHOM_OBJ", "WHOM OBJECT", "whom after prepositions/verbs", "WHOM", "Object whom", "to/for/with + whom", "To who did you give it?", "To whom did you give it?", "Pick whom:", "With whom did you speak?", "With who did you speak?", "With whom did you speak?"),
        n("VERB", "MIXED_PERFECT", "PERFECT REVIEW", "Present/past/future perfect contrast", "PERFECTS", "Perfect map", "have / had / will have + p.p.", "By 2010 she has graduated. (past point)", "By 2010 she had graduated.", "Pick past perfect:", "She had left before noon.", "She has left before noon yesterday.", "She had left before noon."),
        n("VERB", "PASSIVE_PERFECT", "PERFECT PASSIVE", "has been + p.p.", "PERFECT PASSIVE", "Has been p.p.", "have/has been + p.p.", "The files have sent already.", "The files have been sent already.", "Pick:", "The letter has been mailed.", "The letter has mailed.", "The letter has been mailed."),
        n("VERB", "FUTURE_PERFECT", "FUTURE PERFECT", "By + time + will have + p.p.", "FUTURE PERFECT", "By-time mastery", "will have + p.p. + by", "By next year I finish college.", "By next year I will have finished college.", "Pick:", "By June they will have moved.", "By June they move already.", "By June they will have moved."),
        n("VERB", "SEQUENCE_REPORTED", "REPORTED SPEECH TENSES", "backshift basics", "REPORTED SPEECH", "Backshift", "say + past → backshift", "She said she is busy yesterday story.", "She said she was busy.", "Pick backshift:", "He said he would come.", "He said he will come (reporting past).", "He said he would come."),
        n("VERB", "SUBJUNCTIVE_LIGHT", "SUBJUNCTIVE INTRO", "It is essential that he be…", "SUBJUNCTIVE", "Base after demand", "demand/insist that + base", "They insist that he is on time. (demand)", "They insist that he be on time.", "Pick subjunctive:", "It is crucial that she arrive early.", "It is crucial that she arrives early.", "It is crucial that she arrive early."),
        n("VBL", "DANGLING_INTRO", "DANGLING MODIFIERS", "Opener must match subject", "DANGLING", "Match the opener", "Modifier subject = clause subject", "Running for the bus, the rain began.", "Running for the bus, I got soaked.", "Pick fixed:", "To win the prize, she practiced daily.", "To win the prize, practice was needed.", "To win the prize, she practiced daily."),
        n("VBL", "REDUCED_RELATIVE", "REDUCED RELATIVES", "the book written by…", "REDUCED RELATIVE", "Drop who is", "Noun + p.p. phrase", "The man who is standing there is my uncle.", "The man standing there is my uncle.", "Pick reduced:", "the report written last night", "the report who written last night", "the report written last night"),
        n("VBL", "GERUND_PERFECT", "PERFECT GERUND", "having + p.p.", "PERFECT GERUND", "Having p.p.", "having + p.p.", "Having finish, we left.", "Having finished, we left.", "Pick:", "Having studied, she felt ready.", "Having study, she felt ready.", "Having studied, she felt ready."),
        n("REL", "WHAT_VS_WHICH", "WHAT VS WHICH", "what (no noun before) vs which (noun before)", "WHAT/WHICH", "What or which", "what ≠ which after noun", "I liked the movie what we saw.", "I liked the movie which we saw.", "Pick:", "Tell me what you need.", "Tell me which you need. (no noun)", "Tell me what you need."),
        n("REL", "PREP_STRANDING_FORMAL", "PREP PLACEMENT", "formal fronting vs informal stranding", "PREP RELATIVE", "Prep place", "formal: prep + which", "This is the topic about which we spoke.", "This is the topic we spoke about.", "Both ok; pick formal:", "the issue on which we agreed", "the issue which we agreed on it", "the issue on which we agreed"),
        n("REL", "NONRESTRICTIVE_WHO", "NONRESTRICTIVE WHO", "Extra person info", "NONRESTRICTIVE WHO", "Extra who", ", who …,", "My sister who lives in Seoul visited. (one sister?)", "My sister, who lives in Seoul, visited.", "Pick commas for extra:", "Dr. Lee, who chairs the board, spoke.", "Dr. Lee who chairs the board spoke.", "Dr. Lee, who chairs the board, spoke."),
        n("COND", "THIRD_COND", "THIRD CONDITIONAL", "If + had p.p., would have p.p.", "THIRD IF", "Past unreal", "If + had p.p., would have p.p.", "If I studied, I would have passed. (mixed wrong)", "If I had studied, I would have passed.", "Pick third:", "If they had left earlier, they would have arrived on time.", "If they left earlier, they would have arrived.", "If they had left earlier, they would have arrived on time."),
        n("COND", "MIXED_COND", "MIXED CONDITIONALS", "Past cause → present result", "MIXED IF", "Mixed time", "If + had p.p., would + Verb (now)", "If I had slept, I would be tired now. (logic)", "If I had slept, I would not be tired now.", "Pick mixed:", "If she had trained, she would be stronger now.", "If she trained, she would have been stronger now.", "If she had trained, she would be stronger now."),
        n("COND", "INVERSION_COND", "IF OMISSION", "Had I known… / Were I…", "IF INVERSION", "Drop if", "Had + subject + p.p., …", "If I had known, I would help. →", "Had I known, I would have helped.", "Pick inversion:", "Were I taller, I would play center.", "Was I taller, I would play center.", "Were I taller, I would play center."),
        n("ADV", "CORRELATIVE", "CORRELATIVE PARALLELISM", "both…and / either…or / not only…but also", "CORRELATIVE", "Pair joiners", "both X and Y (same form)", "She both likes running and to swim.", "She likes both running and swimming.", "Pick parallel:", "not only smart but also kind", "not only smart but also kindness", "not only smart but also kind"),
        n("ADV", "COLON_EXPLANATION", "COLON EXPLAIN", "Independent: explanation", "COLON EXPLAIN", "Explain after colon", "Claim: explanation", "He failed one reason poor planning.", "He failed for one reason: poor planning.", "Pick colon explain:", "She had one goal: finish the race.", "She had one goal finish the race.", "She had one goal: finish the race."),
        n("ADV", "SVA_QUANT", "QUANTIFIER SVA", "a number of vs the number of", "QUANT SVA", "Number of", "a number of + plural · the number of + singular", "The number of students are rising.", "The number of students is rising.", "Pick:", "A number of students are absent.", "A number of students is absent.", "A number of students are absent."),
        n("ADV", "COMMA_SPLICE_FIX", "COMMA SPLICES", "Don't join independents with only comma", "COMMA SPLICE", "Fix splices", ".; FANBOYS — not bare comma", "The data were clear, the claim failed.", "The data were clear; the claim failed.", "Pick fix:", "It rained; we stayed inside.", "It rained, we stayed inside.", "It rained; we stayed inside."),
        n("VBL", "INFINITIVE_PERFECT", "PERFECT INFINITIVE", "to have + p.p.", "PERFECT INF", "To have p.p.", "to have + p.p.", "She seems to finished.", "She seems to have finished.", "Pick:", "He claims to have seen it.", "He claims to saw it.", "He claims to have seen it."),
        n("VERB", "SAT_TENSE_SHIFT", "UNWARRANTED TENSE SHIFT", "Don't shift tense without reason", "TENSE SHIFT", "Keep Tenses Matched!", "Keep tense consistent", "She walks in and sat down.", "She walked in and sat down.", "Pick consistent:", "He opened the door and entered.", "He opens the door and entered.", "He opened the door and entered."),
    ]
    CURRICULUM[7] = g7
    CURRICULUM[8] = morph(g7, 8, "G8")
    CURRICULUM[9] = morph(g7, 9, "G9")

    g10 = [
        n("SENT", "SAT_INVERSION", "SAT INVERSION", "Fronted negatives / only then", "SAT INVERSION", "Only then aux", "Only then + aux + subject", "Only then I understood.", "Only then did I understand.", "Pick:", "Not until midnight did we leave.", "Not until midnight we left.", "Not until midnight did we leave."),
        n("SENT", "SAT_FRAGMENT_TRAP", "SAT FRAGMENTS", "Which/That clauses as fake sentences", "SAT FRAGMENT", "Clause ≠ sentence", "Relative needs host noun+main", "Which explains the anomaly.", "The note, which explains the anomaly, is brief.", "Pick complete:", "The study that failed was revised.", "That failed was revised.", "The study that failed was revised."),
        n("SENT", "SAT_RUNON", "SAT RUN-ONS", "Fused sentences", "SAT RUN-ON", "Need stronger join", "Independent | Independent needs ;/./FANBOYS", "The hypothesis was bold it lacked evidence.", "The hypothesis was bold; it lacked evidence.", "Pick:", "The sample was small, so results varied.", "The sample was small results varied.", "The sample was small, so results varied."),
        n("SENT", "MODIFIER_PLACE", "MODIFIER PLACEMENT", "Misplaced phrases", "MISPLACED MOD", "Put modifiers close", "Modifier next to target", "The patient was referred to the doctor with stomach pain. (who?)", "The patient with stomach pain was referred to the doctor.", "Pick clearer:", "Covered in mud, the dog shook wildly.", "Covered in mud, we washed the dog.", "Covered in mud, the dog shook wildly."),
        n("POS", "SAT_DICTION", "SAT DICTION", "Precise academic word choice", "SAT DICTION", "Right word", "choose precise diction", "The data was disinterested. (wrong sense)", "The data was inconclusive.", "Pick precise:", "The speaker's allusion to myths worked.", "The speaker's illusion to myths worked.", "The speaker's allusion to myths worked."),
        n("POS", "SAT_ADJ_ADV", "SAT ADJ/ADV", "Academic adjective/adverb misuse", "SAT ADJ/ADV", "Modify correctly", "Adj≠Adv", "She performed real good.", "She performed really well.", "Pick academic:", "The plan seems highly effective.", "The plan seems high effective.", "The plan seems highly effective."),
        n("POS", "SAT_PARALLEL_LIST", "SAT PARALLELISM", "Lists and comparisons", "SAT PARALLEL", "Equal forms", "as much X as Y", "She likes dancing more than to sing.", "She likes dancing more than singing.", "Pick:", "to plan, to draft, and to revise", "to plan, drafting, and revise", "to plan, to draft, and to revise"),
        n("POS", "IDIOM_PREP_SAT", "SAT IDIOMS", "preposition idioms in prose", "SAT IDIOM", "Fixed academic prep", "different from · prefer X to Y", "This result is different than that.", "This result is different from that.", "Pick:", "prefer tea to coffee", "prefer tea than coffee", "prefer tea to coffee"),
        n("NOUN", "SAT_PRONOUN_REF", "SAT PRONOUN REFERENCE", "Ambiguous / missing antecedent", "SAT PRONOUN", "One clear noun", "no vague this/it", "The policy changed, which angered voters, and it was messy. (it?)", "The abrupt policy change angered voters.", "Pick clear:", "Because the law was vague, citizens protested the law.", "Because the law was vague, citizens protested it. (ok if clear)", "Because the law was vague, citizens protested the law."),
        n("NOUN", "SAT_SVA_MODIFIERS", "SAT SVA", "Agreement across long modifiers", "SAT SVA", "Head↔verb", "ignore interrupting phrases", "The cluster of results that surprise analysts are flawed.", "The cluster of results that surprise analysts is flawed.", "Pick:", "The set of arguments is persuasive.", "The set of arguments are persuasive.", "The set of arguments is persuasive."),
        n("NOUN", "SAT_WHO_WHOM", "SAT WHO/WHOM", "Formal object whom", "SAT WHO/WHOM", "Formal case", "whom as object", "The scientist who we consulted agreed.", "The scientist whom we consulted agreed.", "Pick formal object:", "the author whom the panel invited", "the author who the panel invited him", "the author whom the panel invited"),
        n("NOUN", "SAT_COUNT_AGREE", "SAT COUNT AGREEMENT", "one of the Xs who…", "SAT ONE OF", "One of the", "one of the Xs who + plural verb", "She is one of the students who studies hard.", "She is one of the students who study hard.", "Pick:", "He is one of the players who practice daily.", "He is one of the players who practices daily.", "He is one of the players who practice daily."),
        n("VERB", "SAT_TENSE_SEQ", "SAT TENSE SEQUENCE", "Logical time across clauses", "SAT TENSE", "Sequence of tenses", "match narrative time", "Researchers claim they discovered it next year.", "Researchers claim they will discover it next year. / claimed they discovered…", "Pick logical:", "By 1999 the team had published the paper.", "By 1999 the team has published the paper.", "By 1999 the team had published the paper."),
        n("VERB", "SAT_PASSIVE_FOCUS", "SAT PASSIVE", "When passive helps focus", "SAT PASSIVE", "Focus choice", "prefer clear agent when needed", "Mistakes were made. (vague)", "The committee made mistakes.", "Pick clearer agent:", "The lab published the findings.", "The findings were published. (ok if agent unknown)", "The lab published the findings."),
        n("VERB", "SAT_PERFECT_TRAP", "SAT PERFECT TRAPS", "Unnecessary perfect / wrong perfect", "SAT PERFECT", "Need perfect?", "use perfect only for link to now/earlier", "Yesterday I have finished the essay.", "Yesterday I finished the essay.", "Pick simple past:", "Last week she visited Rome.", "Last week she has visited Rome.", "Last week she visited Rome."),
        n("VERB", "SAT_MOOD", "SAT SUBJUNCTIVE", "Demand/insist clauses", "SAT SUBJUNCTIVE", "Base verb mood", "recommend that + base", "The board recommended that he is promoted.", "The board recommended that he be promoted.", "Pick:", "They demanded that she tell the truth.", "They demanded that she tells the truth.", "They demanded that she tell the truth."),
        n("VBL", "SAT_DANGLING", "SAT DANGLING MODIFIERS", "Classic SAT trap", "SAT DANGLING", "Subject match", "opener subject = main subject", "To improve scores, practice is necessary.", "To improve scores, students must practice.", "Pick:", "While reading the study, I noticed a flaw.", "While reading the study, a flaw was noticed.", "While reading the study, I noticed a flaw."),
        n("VBL", "SAT_GERUND_INF", "SAT GERUND/INF", "Pattern verbs in academic prose", "SAT GERUND/INF", "Pattern fidelity", "admit + -ing · refuse + to", "She admitted to cheat.", "She admitted cheating. / admitted to cheating.", "Pick:", "He refused to compromise.", "He refused compromising.", "He refused to compromise."),
        n("VBL", "SAT_PARTICIPLE", "SAT PARTICIPLES", "Reduced modifiers carefully", "SAT PARTICIPLE", "Reduced clause", "p.p. phrase next to noun", "Written in 1900, readers still love the novel. (dangler)", "Written in 1900, the novel still attracts readers.", "Pick:", "Published last year, the book won awards.", "Published last year, awards went to the book.", "Published last year, the book won awards."),
        n("REL", "SAT_FAULT_MOD", "SAT FAULTY MODIFIERS", "which / that attachment", "SAT WHICH", "Which attaches near", "which → nearest suitable noun", "She revised the paper on the desk that was messy. (desk? paper?)", "She revised the messy paper on the desk.", "Pick clearer:", "He mailed the letter that was urgent.", "He mailed the letter in the box that was urgent.", "He mailed the letter that was urgent."),
        n("REL", "SAT_WHAT_CLAUSE", "SAT NOMINAL CLAUSES", "what/whether clauses as nouns", "SAT NOMINAL", "Clause as noun", "what-clause subject/object", "What the data show are surprising. (agreement)", "What the data show is surprising.", "Pick:", "Whether the claim holds remains unclear.", "Whether the claim hold remain unclear.", "Whether the claim holds remains unclear."),
        n("REL", "SAT_PREP_REL", "SAT PREP+RELATIVE", "of which / in which precision", "SAT PREP REL", "Academic relative", "noun + prep + which", "the theory which we depend", "the theory on which we depend", "Pick:", "a method by which results improve", "a method which results improve by it", "a method by which results improve"),
        n("COND", "SAT_MIXED", "SAT MIXED CONDITIONALS", "Time-logic conditionals", "SAT MIXED IF", "Mixed traps", "past perfect cause → present would", "If the sample was larger, the error would have shrunk. (time muddle)", "If the sample had been larger, the error would be smaller now.", "Pick mixed logic:", "If she had invested, she would be wealthier now.", "If she invested, she would have been wealthier now.", "If she had invested, she would be wealthier now."),
        n("COND", "SAT_INVERSION_COND", "SAT COND INVERSION", "Had/Were/Should fronts", "SAT IF INV", "Formal inversion", "Had + S + p.p., …", "If the team had known, they acted sooner. →", "Had the team known, they would have acted sooner.", "Pick:", "Should you need help, call us.", "If should you need help, call us.", "Should you need help, call us."),
        n("COND", "SAT_SUBJ_DEMAND", "SAT DEMAND CLAUSES", "ask/require/insist that", "SAT DEMAND", "That-clause base", "require that + base", "Rules require that each applicant submits ID.", "Rules require that each applicant submit ID.", "Pick:", "They asked that he remain silent.", "They asked that he remains silent.", "They asked that he remain silent."),
        n("ADV", "SAT_SEMI_COLON", "SAT SEMICOLON/COLON", "Join and introduce precisely", "SAT PUNCT", "Semi vs colon", "; links equals · : introduces", "The reason is simple, evidence is weak. (splice)", "The reason is simple: evidence is weak.", "Pick:", "She had one aim: clarity.", "She had one aim; clarity. (unequal)", "She had one aim: clarity."),
        n("ADV", "SAT_CORRELATIVE", "SAT CORRELATIVES", "not only…but also parallelism", "SAT CORRELATIVE", "Paired marks", "not only X but also Y", "The study not only failed but also was costly. (ok) better parallel verbs", "The study not only failed but also cost too much.", "Pick parallel:", "not only accurate but also complete", "not only accurate but also completion", "not only accurate but also complete"),
        n("ADV", "SAT_COMMA_ESSENTIAL", "SAT ESSENTIAL COMMAS", "Restrictive vs nonrestrictive", "SAT COMMA", "Need commas?", "no commas if essential", "Athletes, who train daily, improve. (all athletes?)", "Athletes who train daily improve.", "Pick essential no-comma:", "Students who review notes score higher.", "Students, who review notes, score higher. (implies all)", "Students who review notes score higher."),
        n("ADV", "SAT_SVA_COMPLEX", "SAT COMPLEX SVA", "along with / as well as", "SAT SVA+", "Along with ignore", "with-phrases don't change number", "The director as well as the actors were praised. (director head)", "The director as well as the actors was praised.", "Pick:", "The recipe, together with the notes, is archived.", "The recipe, together with the notes, are archived.", "The recipe, together with the notes, is archived."),
        n("ADV", "SAT_CONCISION", "SAT CONCISION", "Cut redundancy", "SAT CONCISION", "Shorter clearer", "drop doubled meaning", "The reason is because…", "The reason is that… / Because…", "Pick concise:", "Due to rain, play stopped.", "Due to the fact that it rained, play stopped.", "Due to rain, play stopped."),
        n("VBL", "SAT_TOO_ADJ", "SAT INFINITIVE PATTERNS", "enough to / too…to in prose", "SAT TOO/ENOUGH", "Degree patterns", "Adj enough to · too Adj to", "The sample was too small for yielding conclusions.", "The sample was too small to yield conclusions.", "Pick:", "clear enough to publish", "enough clear to publish", "clear enough to publish"),
        n("VERB", "SAT_VOICE_SHIFT", "SAT VOICE CONSISTENCY", "Avoid awkward voice shifts", "SAT VOICE", "Stable voice", "don't flip voice mid-list", "The team designed the study and then the data were analyzed by them.", "The team designed the study and then analyzed the data.", "Pick stable:", "She drafted the plan and presented it.", "She drafted the plan and it was presented by her.", "She drafted the plan and presented it."),
    ]
    CURRICULUM[10] = g10
    CURRICULUM[11] = morph(g10, 11, "G11")
    CURRICULUM[12] = morph(
        g10,
        12,
        "G12",
        {
            "SAT_DICTION": (
                "SAT DICTION MASTERY",
                "High-yield diction traps (allusion/illusion, imply/infer…)",
                "SAT DICTION",
                "Precision words",
                "choose exact academic diction",
                "The author inferred that the hero was brave. (author implies)",
                "The author implied that the hero was brave.",
                "Pick imply:",
                "The data imply a trend.",
                "The data infer a trend.",
                "The data imply a trend.",
            )
        },
    )


def main() -> None:
    expand_higher_grades()
    nodes = []
    for g in range(1, 13):
        rows = CURRICULUM[g]
        assert len(rows) == 32, f"G{g} has {len(rows)} nodes, need 32"
        for t in rows:
            nodes.append(node_from(g, t))

    # uniqueness
    ids = [n["node_id"] for n in nodes]
    assert len(ids) == len(set(ids)), "duplicate node_id"

    out = {
        "version": 1,
        "description": "Grammar Booster master spiral curriculum (8 domains × G1–12). 32 nodes/grade for ≥30 study days.",
        "domains": [{"code": k, "name": v} for k, v in DOMAINS.items()],
        "spiral_stages": ["INTRO", "APP", "EXP", "SAT_MASTERY"],
        "questions_per_node_target": {"min": 20, "max": 30},
        "session_size": 10,
        "node_count": len(nodes),
        "nodes_per_grade": {str(g): 32 for g in range(1, 13)},
        "nodes": nodes,
    }
    path = Path(__file__).resolve().parents[1] / "data" / "curriculum_matrix.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(nodes)} nodes → {path}")
    for g in range(1, 13):
        print(f"  G{g}: 32 nodes · stage {stage_for(g)}")


if __name__ == "__main__":
    main()
