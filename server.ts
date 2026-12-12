import express from "express";
import { createServer as createHttpServer } from "node:http";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import cors from "cors";
import dotenv from "dotenv";
import crypto from "crypto";
import { cleanSolutionText } from "./src/utils/cleanSolution";
import { cleanQuestionText } from "./src/utils/formatQuestionText";
import { normalizeQuestionOptions, normalizeAnswerKey } from "./src/utils/mathSanitizer";
import { normalizeSubtopic } from "./src/utils/subtopicNormalizer";
import chatHandler from "./api/chat";
import srsGenerateHandler from "./api/srs-generate";
import subjectDataHandler, { invalidateSubjectDataCache } from "./api/subject-data";
import bundledMockQuestionsHandler, { invalidateBundledMockQuestionsCache } from "./api/bundled-mock-questions";

dotenv.config();

// Generate deterministic unique question ID from subject and question content
function generateQuestionId(subject: string, questionText: string): string {
  const clean = questionText.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hash = crypto.createHash("md5").update(clean).digest("hex").slice(0, 10);
  const subPrefix = subject.slice(0, 4).toLowerCase();
  return `${subPrefix}_${hash}`;
}

// Clean and normalize single question data object
export function cleanAndNormalizeQuestion(q: any): any {
  if (!q || typeof q !== "object") return q;
  const normOptions = normalizeQuestionOptions(q.options);
  const qText = cleanQuestionText(q.question || q.questionText || "");
  const solText = cleanSolutionText(q.solution || "");
  const answer = normalizeAnswerKey(q.answer || q.correctOption || q.correct_answer || q.correct_option);

  return {
    ...q,
    question: qText,
    questionText: qText,
    options: {
      a: cleanQuestionText(normOptions.a),
      b: cleanQuestionText(normOptions.b),
      c: cleanQuestionText(normOptions.c),
      d: cleanQuestionText(normOptions.d),
      A: cleanQuestionText(normOptions.a),
      B: cleanQuestionText(normOptions.b),
      C: cleanQuestionText(normOptions.c),
      D: cleanQuestionText(normOptions.d),
    },
    answer,
    correctOption: answer.toUpperCase(),
    solution: solText,
  };
}

// Comprehensive SSC Subject Standardizer & Topic-Based Classifier
function inferSubject(raw?: string, q?: any, enriched?: any, mockTitle?: string): { name: string; file: string } {
  const cleanRaw = String(raw || "").trim();
  const isGenericRaw = !cleanRaw || /^(general|n\/?a|unknown|test|sectional|mock|all|default)$/i.test(cleanRaw);

  // Priority 0: Explicit Section / Subject prefix embedded in question text
  const rawQText = String(q?.questionText || q?.question || enriched?.questionText || enriched?.question || "").trim();
  if (/^mathematical abilities/i.test(rawQText)) return { name: "Mathematics", file: "mathematics.json" };
  if (/^reasoning and general intelligence/i.test(rawQText)) return { name: "Reasoning", file: "reasoning.json" };
  if (/^english(\s*\n+|$)/i.test(rawQText)) return { name: "English", file: "english.json" };
  if (/^computer knowledge/i.test(rawQText)) return { name: "Computer Knowledge", file: "computer.json" };

  // Priority 0.5: Question number heuristics for Tier 2 tests
  const qNumMatch = String(q?.questionNumber || q?.q_num || "").match(/\d+/);
  const qNum = qNumMatch ? parseInt(qNumMatch[0], 10) : 0;
  const isTier2Context = /tier\s*(2|ii)\b/i.test(String(mockTitle || q?.testName || ''));

  if (isTier2Context && qNum > 0) {
    if (qNum <= 30) return { name: "Mathematics", file: "mathematics.json" };
    if (qNum <= 60) return { name: "Reasoning", file: "reasoning.json" };
    if (qNum <= 105) return { name: "English", file: "english.json" };
    if (qNum <= 130) return { name: "General Awareness", file: "general_awareness.json" };
    if (qNum <= 150) return { name: "Computer Knowledge", file: "computer.json" };
  }

  const topicStr = [
    enriched?.topic,
    q?.topic,
    enriched?.subtopic,
    q?.subtopic,
    enriched?.conceptTested,
    q?.conceptTested,
    q?.chapter_title,
    q?.tags?.topic,
    q?.tags?.subtopic
  ].filter(Boolean).join(" ").toLowerCase();

  const textStr = [
    enriched?.question,
    enriched?.questionText,
    q?.questionText,
    q?.question,
    enriched?.solution,
    q?.solution,
    mockTitle,
    q?.testName,
    q?.title
  ].filter(Boolean).join(" ");

  // High-Confidence Topic Check for Computer Knowledge
  const isComputerTopic = /\b(computer|cpu|ram|rom|hardware|software|operating system|ms office|ms excel|ms word|powerpoint|shortcut keys?|networking|lan|wan|ip address|cache|compiler|malware|phishing|trojan|firewall|binary|ascii|byte|browser|internet)\b/i.test(topicStr);

  // 1. High-Confidence Topic Check for English
  const isEnglishTopic = /\b(synonyms?|antonyms?|spellings?|misspelt|misspelled|one[- ]word|substitutions?|idioms?|phrases?|cloze|reading comprehension|comprehensions?|spotting errors?|error spottings?|sentence improvements?|active voice|passive voice|direct speech|indirect speech|narrations?|para jumbles?|jumbled|fill in the blanks?|prepositions?|adjectives?|adverbs?|conjunctions?|interjections?|nouns?|pronouns?|tenses?|grammars?|vocabulary|vocab|phrasal verbs?|parts of speech|subject-verb agreement|english)\b/i.test(topicStr);

  // 2. High-Confidence Topic Check for Reasoning
  const isReasoningTopic = /\b(reasoning|intelligence|analog(y|ies)|classifications?|odd one out|coding[- ]decoding|coding decoding|blood relations?|directions? & distance|directions? and distance|order & rankings?|order and rankings?|syllogisms?|venn diagrams?|logical venn|cubes? & dice|cubes? and dice|dice|missing numbers?|number series|alphabet series|letter series|paper foldings?|paper cuttings?|mirror images?|water images?|embedded figures?|figure completions?|counting figures?|counting of figures|seating arrangements?|statements? & conclusions?|statements? & assumptions?|statements? and arguments?|cause and effect|assertion and reason|dictionary order|mathematical operations?)\b/i.test(topicStr);

  // 3. High-Confidence Topic Check for General Awareness
  const isGATopic = /\b(general awareness|static gk|current affairs|histor(y|ies)|ancient history|medieval history|modern history|polity|indian polity|constitutions?|governances?|geograph(y|ies)|physical geography|indian geography|world geography|economics?|indian economy|macroeconomics|microeconomics|biology|chemistry|physics|monuments?|national parks?|wildlife sanctuary|folk dances?|classical dances?|festivals?|fairs and festivals|awards?|honours?|books? & authors?|sports|troph(y|ies)|census|fundamental rights|panchayat)\b/i.test(topicStr);

  // 4. High-Confidence Topic Check for Mathematics
  const isMathTopic = /\b(mathematics|quant|quantitative|percentages?|profits?|loss(es)?|discounts?|ratio(s)? & proportions?|ratio(s)? and proportions?|mixtures? & alligations?|alligation|time & works?|pipes? & cisterns?|pipes? and cisterns?|time, speed & distance|time and distance|speed and distance|boats? & streams?|boat and stream|trains?|simple interests?|compound interests?|installments?|partnerships?|averages?|number systems?|simplifications?|surds & indices|surds and indices|lcm & hcfs?|lcm and hcfs?|divisibilit(y|ies)|algebra|geometr(y|ies)|circles?|triangles?|quadrilaterals?|mensurations?|trigonometr(y|ies)|height(s)? & distance(s)?|heights and distances|coordinate geometr(y|ies)|data interpretations?|statistics?|probabilit(y|ies))\b/i.test(topicStr);

  // Priority 1: When topic is clear, trust the topic!
  if (isComputerTopic) return { name: "Computer Knowledge", file: "computer.json" };
  if (isEnglishTopic) return { name: "English", file: "english.json" };
  if (isReasoningTopic) return { name: "Reasoning", file: "reasoning.json" };
  if (isGATopic) return { name: "General Awareness", file: "general_awareness.json" };
  if (isMathTopic) return { name: "Mathematics", file: "mathematics.json" };

  // Priority 2: If rawSubject explicitly specifies a specific non-generic subject
  if (!isGenericRaw) {
    if (/computer/i.test(cleanRaw)) return { name: "Computer Knowledge", file: "computer.json" };
    if (/eng|verbal ability|comprehension/i.test(cleanRaw) && !/reasoning/i.test(cleanRaw)) return { name: "English", file: "english.json" };
    if (/reason|intel/i.test(cleanRaw)) return { name: "Reasoning", file: "reasoning.json" };
    if (/aware|gk|gs|\bga\b|knowledge/i.test(cleanRaw)) return { name: "General Awareness", file: "general_awareness.json" };
    if (/quant|math|aptitude|arithmetic/i.test(cleanRaw)) return { name: "Mathematics", file: "mathematics.json" };
  }

  // Priority 3: Check content patterns (question text/LaTeX/keywords)
  const isEnglishContent = /\b(antonym of|synonym of|one-word substitution|one word substitute|correctly spelt|misspelt|misspelled|grammatically correct|grammatical error|underlined (word|phrase|segment|part)|most appropriate option to fill|fill in the blank|meaning of the given (idiom|phrase)|passive form|active form|reported speech|indirect speech|direct speech|jumbled sentence|cloze test|identify the segment that contains a grammatical error|select the most appropriate)\b/i.test(textStr);
  if (isEnglishContent) return { name: "English", file: "english.json" };

  const isReasoningContent = /\b(coded as|in a certain code|mirror image of the given figure|water image|when the paper is folded|transparent sheet is folded|embedded in the given figure|meaningful order of the following words|dictionary order|brother of|sister of|facing north|facing south|which conclusion|statements:\s*\(?1\)?|select the figure from among the given options that can replace the question mark)\b/i.test(textStr);
  if (isReasoningContent) return { name: "Reasoning", file: "reasoning.json" };

  const isGAContent = /\b(dynasty|mughal|maurya|gupta|delhi sultanate|constitution of india|article \d+|fundamental rights|amendment act|panchayati raj|governor|vice president|president of india|national park|biosphere reserve|chemical formula|atomic number|photosynthesis|dna|rna|deficiency of|padma shri|padma vibhushan|bharat ratna|nobel prize)\b/i.test(textStr);
  if (isGAContent) return { name: "General Awareness", file: "general_awareness.json" };

  const isMathContent = /(\$|\\frac|\\sqrt|\\degree|\\pi|\\text\{|\^2|\^3)/.test(textStr) ||
    /\b(inradius|circumradius|hypotenuse|chord|tangent|semi-perimeter|cost price|selling price|marked price|simple interest|compound interest|divisible by|find the value of|evaluated as|polynomial|quadratic equation)\b/i.test(textStr);
  if (isMathContent) return { name: "Mathematics", file: "mathematics.json" };

  // Priority 4: Check mockTitle if present
  if (mockTitle) {
    if (/eng/i.test(mockTitle)) return { name: "English", file: "english.json" };
    if (/reason|intel/i.test(mockTitle)) return { name: "Reasoning", file: "reasoning.json" };
    if (/gk|ga|aware/i.test(mockTitle)) return { name: "General Awareness", file: "general_awareness.json" };
    if (/math|quant/i.test(mockTitle)) return { name: "Mathematics", file: "mathematics.json" };
  }

  // Fallback
  return { name: "Mathematics", file: "mathematics.json" };
}

function normalizeSubject(raw?: string, q?: any, enriched?: any, mockTitle?: string): { name: string; file: string } {
  return inferSubject(raw, q, enriched, mockTitle);
}

// Fast Rule-Based SSC Topic Matcher (instant local fallback)
function getLocalTopicTag(subject: string, text: string, currentTopic?: string): string {
  const isReasoning = /reasoning|intel/i.test(subject);
  const s = text.toLowerCase();

  if (isReasoning) {
    // Invalidate obvious cross-subject or cross-topic misclassifications
    if (
      currentTopic === "Number System" ||
      currentTopic === "Static GK" ||
      (currentTopic === "Analogy" && /\b(given series|breaks the pattern|odd number pair|reverse alphabetical|arranged in the reverse)\b/i.test(s)) ||
      (currentTopic === "Coding-Decoding" && /\b(interchanged|equation|pairs of letters|vowel is changed)\b/i.test(s)) ||
      (currentTopic === "Seating Arrangement" && /\b(flagpoles|rank|corridor|how many flagpoles|from the left end and)\b/i.test(s)) ||
      (currentTopic === "Syllogism" && !/\b(all\s+\w+\s+are|some\s+\w+\s+are|no\s+\w+\s+is)\b/i.test(s))
    ) {
      currentTopic = undefined;
    }
  }

  if (/english/i.test(subject)) {
    if (
      currentTopic === "English Comprehension" ||
      currentTopic === "English" ||
      currentTopic === "Statement & Conclusion" ||
      currentTopic === "Time & Work" ||
      currentTopic === "Prepositions" ||
      currentTopic === "Articles" ||
      currentTopic === "Conjunctions" ||
      currentTopic === "Pronouns" ||
      currentTopic === "Tenses" ||
      currentTopic === "Subject-Verb Agreement"
    ) {
      currentTopic = undefined;
    }
  }

  if (currentTopic && currentTopic !== "General" && currentTopic !== "Unknown") {
    return currentTopic;
  }

  if (/mathematics|quant/i.test(subject)) {
    // 1. Data Interpretation
    if (/\b(bar graph|pie chart|table shows|histogram|line graph|data interpretation)\b/i.test(s)) return "Data Interpretation";
    // 2. Trigonometry & Height & Distance
    if (/\b(height and distance|angle of elevation|angle of depression)\b/i.test(s)) return "Height & Distance";
    if (/\b(sin|cos|tan|cot|sec|cosec|trigonometr)\b/i.test(s)) return "Trigonometry";
    // 3. Coordinate Geometry & Geometry
    if (/\b(coordinate|collinear|slope of|abscissa|ordinate|equation of line|line intersects)\b/i.test(s)) return "Coordinate Geometry";
    if (/\b(triangle|circle|chord|tangent|rhombus|parallelogram|trapezium|centroid|orthocenter|circumcenter|incenter|secant)\b/i.test(s)) return "Geometry";
    // 4. Mensuration 3D & 2D
    if (/\b(cone|cylinder|sphere|hemisphere|cuboid|cube|frustum|surface area|volume of)\b/i.test(s)) return "Mensuration 3D";
    if (/\b(area of triangle|area of circle|perimeter|semi-circle|sector|quadrilateral area|area of a rhombus|area of rectangle)\b/i.test(s)) return "Mensuration 2D";
    // 5. Statistics & Probability
    if (/\b(probability|sample space|dice is rolled|cards are drawn|coin is tossed)\b/i.test(s)) return "Probability";
    if (/\b(median|mode|variance|standard deviation|frequency distribution|statistics)\b/i.test(s)) return "Statistics";
    // 6. Boats & Streams, Trains, Time Speed & Distance
    if (/\b(boat|motorboat|stream|downstream|upstream|still water)\b/i.test(s)) return "Boats & Streams";
    if (/\b(train|platform|passes a pole|crosses a bridge|length of the train)\b/i.test(s)) return "Trains";
    if (/\b(speed|km\/h|relative speed|circular race|\brace\b|distance of \d+|km in \d+ hours|car travels|thief was spotted by a policeman|policeman started the chase)\b/i.test(s)) return "Time, Speed & Distance";
    // 7. Pipes & Cisterns & Time & Work
    if (/\b(pipes?|cistern|emptying|filling tap|leak in a tank)\b/i.test(s)) return "Pipes & Cisterns";
    if (/\b(work|worker|efficiency|alternate days?|days to complete|men and \d+ women can do a work)\b/i.test(s)) return "Time & Work";
    // 8. Mixture & Alligation & Partnership
    if (/\b(mixture|alligation|mixes|vessel has milk to water|replaced by water|types of flour|alloy|milk to water ratio equal to)\b/i.test(s)) return "Mixture & Alligation";
    if (/\b(partnership|invested in a business|business together|share of profit after|ratio of their investment|withdraw half his capital|three friends a, b, c invested)\b/i.test(s)) return "Partnership";
    // 9. Compound & Simple Interest
    if (/\b(compound interest|compounded|compounded annually|compounded half-yearly|compounded 8-monthly)\b/i.test(s)) return "Compound Interest";
    if (/\b(simple interest|per annum is ₹|sum becomes \d+ times|invested at \d+% per annum)\b/i.test(s)) return "Simple Interest";
    // 10. Profit, Loss & Discount
    if (/\b(marked price|cost price|selling price|discount|gain percentage|loss percentage|profit percentage|loss of|marked at|sold at rs|loss%)\b/i.test(s)) return "Profit, Loss & Discount";
    // 11. Average
    if (/\b(average|mean of|average score|average age|average salary|average weight|average of 5 results|average of a number)\b/i.test(s)) return "Average";
    // 12. Ratio & Proportion
    if (/\b(ratio|proportion|fourth proportional|mean proportional|third proportional|ratio of the number of|ratio equal to|divided among \d+|numbers are in the ratio|a : b =|ratio of their ages|2\/7 of the students are girls)\b/i.test(s)) return "Ratio & Proportion";
    // 13. Percentage
    if (/\b(percent|percentage|increased by \d+%|decreased by \d+%|\d+% of|marks and failed by|pass percentage|falls short by \d+ marks to pass|population of a city is increased|population decreases by|gives 7 parts .* what percentage)\b/i.test(s)) return "Percentage";
    // 14. LCM & HCF
    if (/\b(hcf|lcm|highest common factor|least common multiple)\b/i.test(s)) return "LCM & HCF";
    // 15. Simplification & Number System & Algebra
    if (/\b(simplify|simplification|value of \(\d+|\b(bodmas)\b)\b/i.test(s)) return "Simplification";
    if (/\b(divisible|remainder|prime number|unit digit|reciprocal|sum of two numbers is \d+ and their product)\b/i.test(s)) return "Number System";
    if (/\b(x\s*[\+\-\*\/]|polynomial|quadratic|x\^2|a\^3|b\^3|linear equation|identity|equation x\s*\/)\b/i.test(s)) return "Algebra";
    return "Number System";
  }

  if (isReasoning) {
    if (/\b(dice|cube|opposite to the face|positions of the same dice)\b/i.test(s)) return "Cube & Dice";
    if (/\b(interchange the signs|interchange the two signs|correct equation|mathematical operator|operator.*means|which two numbers should be interchanged|which of the two digits should be interchanged|equations will be correct)\b/i.test(s)) return "Mathematical Operations";
    if (/\b(in a row of|row of children|how many children are there in that row|ranks? \d+|from the left end|from the right end|from the top|from the bottom|ranking|order and ranking|flagpoles|midway between)\b/i.test(s)) return "Order & Ranking";
    if (/\b(walks? \d+|turns? left|turns? right|walked \d+|towards north|towards south|towards east|towards west|shortest distance between .* starting|compass started giving wrong directions)\b/i.test(s)) return "Direction & Distance";
    if (/\b(mirror image)\b/i.test(s)) return "Mirror Image";
    if (/\b(water image)\b/i.test(s)) return "Water Image";
    if (/\b(paper is folded|paper folding|unfolded|cutting)\b/i.test(s)) return "Paper Folding & Cutting";
    if (/\b(embedded|hidden figure)\b/i.test(s)) return "Embedded Figure";
    if (/\b(incomplete figure|figure completion|complete the given figure|pattern figure)\b/i.test(s)) return "Figure Completion";
    if (/\b(number of triangles|number of squares|counting of figures|figure counting|how many triangles)\b/i.test(s)) return "Figure Counting";
    if (/\b(clock|calendar|day of the week|leap year)\b/i.test(s)) return "Clock & Calendar";
    if (/\b(circular table|facing the center|linear row|seating arrangement|sitting in a row|sitting second to the left)\b/i.test(s)) return "Seating Arrangement";
    if (/\b(mother|father|brother|sister|son|daughter|uncle|aunt|nephew|niece|husband|wife|photograph|blood relation|father-in-law)\b/i.test(s)) return "Blood Relations";
    if (/\b(all\s+\w+\s+are|some\s+\w+\s+are|no\s+\w+\s+is)\b/i.test(s)) return "Syllogism";
    if (/\b(statement and assumption|assumption)\b/i.test(s)) return "Statement & Assumption";
    if (/\b(statement:?|conclusions?:?|statement is given followed by a few conclusions)\b/i.test(s)) return "Statement & Conclusion";
    if (/\b(venn diagram|represents the relationship)\b/i.test(s)) return "Venn Diagram";
    if (/\b(odd one out|three of the following|four words have been given of which three are alike|does not belong|classification|odd number pair)\b/i.test(s)) return "Classification / Odd One Out";
    if (/\b(pairs of letters|letter immediately succeeding|reverse alphabetical order|alphabetical order|word formation)\b/i.test(s)) return "Alphabet Test";
    if (/\b(decimal number and smallest decimal|arithmetical reasoning)\b/i.test(s)) return "Arithmetical Reasoning";
    if (/\b(replace the question mark|number series|breaks the pattern|pattern|number sequence|\d+,\s*\d+,\s*\d+|cluster of five integers)\b/i.test(s)) return "Number Series";
    if (/\b(letter series|letter, number, symbol series|sequentially placed in the blanks of the given series)\b/i.test(s)) return "Letter & Symbol Series";
    if (/\b(coded as|code language|coding-decoding)\b/i.test(s)) return "Coding-Decoding";
    if (/\b(related to the third|in the same way as|analogy|related in the same)\b/i.test(s)) return "Analogy";
    if (/\b(missing number|matrix)\b/i.test(s)) return "Missing Number";
    if (/\b(puzzle)\b/i.test(s)) return "Puzzle";
    return "General Reasoning";
  }

  if (/english/i.test(subject)) {
    if (/\b(correctly spelt|incorrectly spelt|misspelt|spelling|spelled|spelt)\b/i.test(s)) return "Spelling Errors";
    if (/\b(indirect speech|direct speech|reported speech|narration)\b/i.test(s)) return "Direct & Indirect Speech";
    if (/\b(passive voice|active voice)\b/i.test(s)) return "Active & Passive Voice";
    if (/\b(one word substitution|one-word substitute|one word substitute|group of words|single word for|can be substituted by|ows)\b/i.test(s)) return "One Word Substitution";
    if (/\b([P-S]{4}|jumbled|para jumbles?|arrange the sentences|order of the parts|order to form a meaningful|sentence rearrangement)\b/i.test(s)) return "Para Jumbles";
    if (/\b(substitute the underlined|substitute the bold|improve the underlined|improve the segment|sentence improvement)\b/i.test(s)) return "Sentence Improvement";
    if (/\b(synonym|antonym|similar in meaning|opposite in meaning|closest in meaning|homonym)\b/i.test(s)) return "Synonyms & Antonyms";
    if (/\b(idiom|phrase)\b/i.test(s)) return "Idioms & Phrases";
    if (/\b(what will come in blank \(\d+\)|blank \(\d+\)|cloze test|cloze passage)\b/i.test(s)) return "Cloze Test";
    if (/\b(according to the passage|based on the passage|author's tone|author’s tone|reading comprehension)\b/i.test(s)) return "Reading Comprehension";
    if (/\b(fill in the blank|single filler|double filler)\b/i.test(s)) return "Fill in the Blanks";
    if (/\b(grammatical error|spot the error|contains an error|spotting error|grammatically correct)\b/i.test(s)) return "Spotting Errors";
    if (/\b(cloze)\b/i.test(s)) return "Cloze Test";
    if (/\b(passage)\b/i.test(s)) return "Reading Comprehension";
    if (/\b(blank)\b/i.test(s)) return "Fill in the Blanks";
    return "Spotting Errors";
  }

  if (/general awareness|gk|gs|ga|knowledge/i.test(subject)) {
    // 1. Static GK: Dance, Music, Festivals
    if (/\b(kathak|bharatanatyam|kathakali|kuchipudi|odissi|manipuri|mohiniyattam|sattriya|garba|bhangra|ghoomar|lavani|yakshagana|chhau|classical dance|folk dance)\b/i.test(s)) return "Folk & Classical Dances";
    if (/\b(sitar|sarod|tabla|shehnai|flute|veena|santur|ghat|ghatam|sarangi|mridangam|hindustani classical music|carnatic music|raga|ragas|gharana|vocal|andolan)\b/i.test(s)) return "Music & Musical Instruments";
    if (/\b(festival|bihu|hornbill|losar|pongal|onam|chath|pushkar mela|fair|harvest festival)\b/i.test(s)) return "Festivals & Fairs";

    // 2. Static GK: Awards, Books, Sports
    if (/\b(sangeet natak akademi|sahitya akademi|arjuna award|khel ratna|padma vibhushan|padma bhushan|padma shri|bharat ratna|nobel prize|dadasaheb phalke|jnanpith|award|national award)\b/i.test(s)) return "Awards & Honours";
    if (/\b(written by|author of the book|novel|autobiography|memoir|the serpent and the rope|in praise of coalition politics|author)\b/i.test(s)) return "Books & Authors";
    if (/\b(olympic|commonwealth games|asian games|khelo india|cricket|fifa|football|badminton|tennis|hockey|trophy|cup|medal tally|motto of the 2026)\b/i.test(s)) return "Sports & Trophies";

    // 3. Static GK: Heritage, Org, Census, Days
    if (/\b(unesco|world heritage|terracotta|temple|monument|caves?|ajanta|ellora|elephanta|konark|khajuraho|red fort|taj mahal|qutb minar|brihadisvara|shore temple|sun temple)\b/i.test(s)) return "Temples, Monuments & Heritage Sites";
    if (/\b(brics|asean|saarc|united nations|\bun\b|who|unicef|imf|world bank|wto|nato|ilo|unep|headquarters)\b/i.test(s)) return "International Organisations";
    if (/\b(census|literacy rate|sex ratio|population density)\b/i.test(s)) return "Census & Demographics";
    if (/\b(celebrated on|observed on|world environment day|earth day|water day|international yoga day|theme of|ai hackathon 2025|important day)\b/i.test(s)) return "Important Days & Themes";

    // 4. History (Ancient, Medieval, Modern)
    if (/\b(harappan|indus valley|mohenjo|vedic|rigveda|upanishad|buddhism|buddha|jainism|mahavira|tirthankara|maurya|ashoka|chandragupta|magadha|mahajanapada|gupta|harshavardhana|sangam|stone age|paleolithic|neolithic|mesolithic|rajendra i|chola dynasty|pallava|chalukya)\b/i.test(s)) return "Ancient History";
    if (/\b(firoz tughlaq|delhi sultanate|slave dynasty|khilji|tughlaq|lodhi|sayyid|mughal|babur|humayun|akbar|jahangir|shah jahan|aurangzeb|maratha|shivaji|peshwa|vijayanagar|bahmani|jayapala|battle of peshawar|tansen)\b/i.test(s)) return "Medieval History";
    if (/\b(east india company|battle of plassey|battle of buxar|governor-general|viceroy|lord lansdowne|lord dalhousie|lord curzon|lord canning|revolt of 1857|sepoy mutiny|indian national congress|gandhi|non-cooperation|civil disobedience|quit india|cabinet mission|partition of bengal|act allotted ₹1 lakh|government of india act|lala lajpat rai|princely states|battle of aliwal|khalsa army|british-era structures|james wilson)\b/i.test(s)) return "Modern History";

    // 5. Polity
    if (/\b(fundamental rights?|fundamental duties|dpsp|directive principles|article 1[4-9]|article 2[0-9]|article 3[0-2]|article 51a|habeas corpus|mandamus)\b/i.test(s)) return "Fundamental Rights & Duties";
    if (/\b(president of india|vice president|prime minister|council of ministers|governor|chief minister|supreme leader)\b/i.test(s)) return "Union & State Executive";
    if (/\b(parliament|lok sabha|rajya sabha|speaker|money bill|state legislative assembly|vidhan sabha|death penalty)\b/i.test(s)) return "Parliament & State Legislature";
    if (/\b(supreme court|high court|chief justice|judicial review|writs?)\b/i.test(s)) return "Judiciary";
    if (/\b(panchayat|panchayati raj|73rd amendment|74th amendment|municipality|gram sabha)\b/i.test(s)) return "Panchayati Raj & Local Government";
    if (/\b(constitution|preamble|constituent assembly|schedule \d+|amendment|article \d+|election commission|cag)\b/i.test(s)) return "Indian Polity & Constitution";

    // 6. Geography
    if (/\b(national park|wildlife sanctuary|biosphere reserve|tiger reserve|mudumalai|biodiversity|endangered spec|critically endangered)\b/i.test(s)) return "National Parks & Environment";
    if (/\b(himalaya|river|ganga|indus|brahmaputra|godavari|krishna|kaveri|narmada|tapti|western ghats|eastern ghats|delta|tributary|ujh multipurpose|fossil parks|rohtang tunnel)\b/i.test(s)) return "Indian Drainage & Physiography";
    if (/\b(monsoon|soil|alluvial|black soil|laterite|climate|rainfall)\b/i.test(s)) return "Indian Climate & Soil";
    if (/\b(earth rotation|earthquake|volcano|atmosphere|troposphere|stratosphere|ocean current|tides?|solar system)\b/i.test(s)) return "Physical Geography";
    if (/\b(continent|desert|sahara|strait|equator|tropic of)\b/i.test(s)) return "World Geography";

    // 7. Economics
    if (/\b(rbi|reserve bank|repo rate|monetary policy|bank rate|inflation|deflation|money supply)\b/i.test(s)) return "Banking & Monetary Policy";
    if (/\b(budget|fiscal policy|fiscal deficit|direct tax|indirect tax|gst|income tax)\b/i.test(s)) return "Fiscal Policy & Budget";
    if (/\b(gdp|gnp|national income|per capita income|economic growth|five year plan)\b/i.test(s)) return "Macroeconomics & National Income";
    if (/\b(demand|supply|elasticity|monopoly|market)\b/i.test(s)) return "Microeconomics & Markets";
    if (/\b(pmay|pradhan mantri awas|sampann|scheme|agriculture are given below)\b/i.test(s)) return "Government Schemes & Policies";

    // 8. General Science: Biology, Chemistry, Physics
    if (/\b(cell|mitochondria|dna|rna|hormone|enzyme|vitamin|disease|bacteria|virus|food- \(i\) sugar|autism|asd|preserving food|human ear)\b/i.test(s)) return "Biology";
    if (/\b(acid|base|chemical|periodic table|atomic|metal|non-metal|ndma|nitrosamine)\b/i.test(s)) return "Chemistry";
    if (/\b(newton|velocity|force|gravity|energy|power|light|speed of light|vacuum|sound|frequency|electricity|voltage|distance–time graph|uniform speed|amca|combat aircraft|exercise rotor clap)\b/i.test(s)) return "Physics";

    return "Static GK";
  }

  return "General";
}

interface AIEnrichmentResult {
  topic: string;
  subtopic?: string;
  conceptTested?: string;
  questionText?: string;
  options?: Record<string, string>;
  solution?: string;
  correctOption?: string;
}

// Robust JSON Sanitizer for LLM outputs:
// Fixes unescaped inner quotes, unescaped LaTeX backslashes (\underline, \unit, \alpha, \sqrt, etc.), and bad Unicode escapes
function sanitizeJsonString(raw: string): string {
  let result = "";
  let inString = false;
  let i = 0;

  while (i < raw.length) {
    const char = raw[i];

    if (!inString) {
      if (char === '"') {
        inString = true;
      }
      result += char;
      i++;
    } else {
      if (char === '"') {
        // Peek ahead to determine if this is genuinely a closing quote or an unescaped inner quote
        let j = i + 1;
        while (j < raw.length && (raw[j] === ' ' || raw[j] === '\t' || raw[j] === '\r' || raw[j] === '\n')) {
          j++;
        }
        const next = raw[j];
        // In valid JSON, a closing quote for a value is followed by ',', '}', ']', or ':' (if it was a key)
        const isClosingQuote = next === ',' || next === '}' || next === ']' || next === ':' || j >= raw.length;

        if (isClosingQuote) {
          inString = false;
          result += char;
          i++;
        } else {
          // Unescaped inner quote inside string value (e.g. idiom "apple of eye") -> escape it so JSON.parse succeeds!
          result += '\\"';
          i++;
        }
      } else if (char === '\\') {
        const next = raw[i + 1];
        if (next === undefined) {
          result += "\\\\";
          i++;
        } else if (next === '"' || next === '\\' || next === '/' || next === 'b' || next === 'f' || next === 'n' || next === 'r' || next === 't') {
          result += char + next;
          i += 2;
        } else if (next === 'u') {
          // Check if followed by 4 hex digits
          const hex = raw.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            result += char + next + hex;
            i += 6;
          } else {
            // Bad unicode escape (e.g. \underline, \unit, \upsilon, \union) -> escape the backslash!
            result += "\\\\u";
            i += 2;
          }
        } else {
          // Unescaped backslash before non-standard JSON escape (e.g. \alpha, \theta, \times, \text, \(, \[, etc.)
          result += "\\\\" + next;
          i += 2;
        }
      } else if (char === '\n') {
        result += "\\n";
        i++;
      } else if (char === '\r') {
        result += "\\r";
        i++;
      } else if (char === '\t') {
        result += "\\t";
        i++;
      } else {
        result += char;
        i++;
      }
    }
  }

  // Strip trailing commas before closing braces/brackets (e.g. { "A": "...", } -> { "A": "..." })
  result = result.replace(/,\s*([\]}])/g, '$1');

  return result;
}

// Fallback extractor that extracts individual JSON objects { ... } from text if outer array is slightly damaged
function extractJsonObjects(text: string): any[] {
  const objects: any[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let escape = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (c === '\\') {
      escape = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (c === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (c === '}') {
        depth--;
        if (depth === 0 && start !== -1) {
          const objStr = text.slice(start, i + 1);
          try {
            const obj = JSON.parse(sanitizeJsonString(objStr));
            if (obj && typeof obj === 'object') {
              objects.push(obj);
            }
          } catch {
            // Skip unparseable chunk
          }
          start = -1;
        }
      }
    }
  }
  return objects;
}

function parseGeminiJsonArray(rawText: string): any[] {
  let text = (rawText || "[]").trim();
  if (text.startsWith("```json")) text = text.slice(7);
  if (text.startsWith("```")) text = text.slice(3);
  if (text.endsWith("```")) text = text.slice(0, -3);
  text = text.trim();

  // 1. Try direct parse first
  try {
    const direct = JSON.parse(text);
    if (Array.isArray(direct)) return direct;
  } catch {
    // Continue to sanitization
  }

  // 2. Sanitize unescaped inner quotes, invalid backslashes, bad unicode escapes (\underline etc.) and unescaped control chars
  const sanitized = sanitizeJsonString(text);
  try {
    const parsed = JSON.parse(sanitized);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // 3. Fallback: extract substring between first '[' and last ']'
    const firstBracket = sanitized.indexOf('[');
    const lastBracket = sanitized.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      const sliced = sanitized.slice(firstBracket, lastBracket + 1);
      try {
        const slicedParsed = JSON.parse(sliced);
        if (Array.isArray(slicedParsed)) return slicedParsed;
      } catch {
        // Fall through to object extractor
      }
    }

    // 4. Resilient Fallback: Extract individual { ... } objects
    const extracted = extractJsonObjects(sanitized);
    if (Array.isArray(extracted) && extracted.length > 0) {
      return extracted;
    }
  }
  throw new Error("Gemini response is not a valid JSON array");
}

// AI Batch Classifier & Structure Refiner:
// - Classifies SSC CGL syllabus topic, granular subtopic, and specific concept tested
// - Cleans corrupted formatting or UI artifacts from question and solution
// - Resolves "N/A" correct options by analyzing question, options, and solution
// If AI classification fails or API key is missing, throws an error and stops execution.
async function classifyAndRefineBatchWithAI(questions: any[]): Promise<AIEnrichmentResult[]> {
  const results: AIEnrichmentResult[] = new Array(questions.length).fill(null);
  const toProcessIndices: number[] = [];

  // Identify questions that need AI classification, N/A answer resolution, or structural cleanup
  questions.forEach((q, idx) => {
    const existingTopic = q.topic;
    const existingSubtopic = q.subtopic;
    const rawSub = (q.subject || q.section || "").toLowerCase();
    const isReasoning = rawSub.includes("reason") || rawSub.includes("intel");
    const isMismatchedReasoning = isReasoning && (
      existingTopic === "Number System" ||
      existingTopic === "Static GK" ||
      (existingTopic === "Analogy" && /\b(replace the question mark|in the given series|breaks the pattern|odd number pair|reverse alphabetical|arranged in the reverse)\b/i.test(q.questionText || q.question || "")) ||
      (existingTopic === "Coding-Decoding" && /\b(interchanged|equation|pairs of letters|vowel is changed)\b/i.test(q.questionText || q.question || "")) ||
      (existingTopic === "Seating Arrangement" && /\b(flagpoles|rank|corridor|how many flagpoles|from the left end and)\b/i.test(q.questionText || q.question || "")) ||
      (existingTopic === "Syllogism" && !/\b(all\s+\w+\s+are|some\s+\w+\s+are|no\s+\w+\s+is)\b/i.test(q.questionText || q.question || ""))
    );

    // Detect Matrix / Missing Number / Grid questions
    const qText = (q.questionText || q.question || "").trim();
    const isMatrixQuestion = 
      /\b(matrix|missing number|number puzzle|box matrix|grid matrix)\b/i.test(existingTopic || "") ||
      /\b(matrix|missing number|replace the question mark \(\?\)|study the given pattern|find the missing number)\b/i.test(qText) ||
      /\b(row 1|row 2|row 3|column 1|column 2|column 3)\b/i.test(q.solution || "") ||
      /(?:^\s*\d+\s*[\r\n]+){4,}/m.test(qText);

    const sendMatrixToAI = process.env.SEND_MOCK_MATRIX_TO_AI !== "false";
    const forceAIForMatrix = sendMatrixToAI && isMatrixQuestion;

    const rawOpts = q.options || {};
    const optA = String(rawOpts.A || rawOpts.a || "").trim();
    const optB = String(rawOpts.B || rawOpts.b || "").trim();
    const optC = String(rawOpts.C || rawOpts.c || "").trim();
    const optD = String(rawOpts.D || rawOpts.d || "").trim();
    const hasValidOptions = 
      optA.length > 0 && optB.length > 0 && optC.length > 0 && optD.length > 0 &&
      optA.toLowerCase() !== "n/a" && optB.toLowerCase() !== "n/a" &&
      optC.toLowerCase() !== "n/a" && optD.toLowerCase() !== "n/a" &&
      !/\b(option\s*1|option\s*a)\s*:\s*(option\s*1|option\s*a)\b/i.test(optA);

    const isSubjectLevelTopic = existingTopic === "English Comprehension" || existingTopic === "English" || existingTopic === "Quantitative Aptitude" || existingTopic === "General Awareness" || existingTopic === "General Intelligence and Reasoning";
    const hasValidTopic = existingTopic && existingTopic !== "General" && existingTopic !== "Unknown" && !isSubjectLevelTopic && !isMismatchedReasoning;
    const hasValidSubtopic = existingSubtopic && existingSubtopic !== "General" && existingSubtopic !== "Unknown" && existingSubtopic !== "English Comprehension" && existingSubtopic !== "English";
    const hasValidAnswer = q.correctOption && q.correctOption !== "N/A" && /^[A-D]$/i.test(q.correctOption.trim());
    const hasCleanText = !(q.questionText || q.question || "").includes("Reattempt mode is Off");

    if (hasValidTopic && hasValidSubtopic && hasValidAnswer && hasCleanText && hasValidOptions && !forceAIForMatrix) {
      results[idx] = {
        topic: existingTopic,
        subtopic: existingSubtopic,
        conceptTested: q.conceptTested || "",
        questionText: (q.questionText || q.question || "").trim(),
        options: {
          A: optA,
          B: optB,
          C: optC,
          D: optD,
          a: optA,
          b: optB,
          c: optC,
          d: optD
        },
        solution: (q.solution || "").trim(),
        correctOption: q.correctOption.trim().toUpperCase()
      };
    } else {
      toProcessIndices.push(idx);
    }
  });

  if (toProcessIndices.length === 0) {
    console.log(`[AI Processor] All ${questions.length} questions already complete. Skipping AI.`);
    return results;
  }

  console.log(`[AI Processor] ${questions.length - toProcessIndices.length} questions already complete. Processing ${toProcessIndices.length} questions with Gemini AI for topic tagging, structure cleanup, and N/A answer resolution...`);

  const apiKey = (process.env.GEMINI_API_KEY || '').replace(/^["']|["']$/g, '').trim();
  const questionsToProcess = toProcessIndices.map(i => questions[i]);

  if (!apiKey || apiKey === "your_gemini_api_key_here" || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY is missing or unconfigured in D:\\My-Project\\CGL-APP\\.env. Please provide a valid Gemini API key.");
  }

  const modelName = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  console.log(`[AI Processor] Processing ${questionsToProcess.length} questions in mini-batches with Gemini (${modelName})...`);

  try {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey });
    const CHUNK_SIZE = 5;

    for (let c = 0; c < toProcessIndices.length; c += CHUNK_SIZE) {
      const chunkIndices = toProcessIndices.slice(c, c + CHUNK_SIZE);
      const chunkQuestions = chunkIndices.map(i => questions[i]);

      console.log(`[AI Processor] 🚀 Batch ${Math.floor(c / CHUNK_SIZE) + 1}/${Math.ceil(toProcessIndices.length / CHUNK_SIZE)} (${chunkQuestions.length} questions)...`);

      const promptText = `You are an expert SSC CGL Exam Content Refiner. Process each question carefully:

Tasks for each question:
1. "topic": Classify strictly into its official SSC CGL main syllabus topic:
   - For Reasoning (General Intelligence):
     * Analogy (Semantic Analogy, Number Analogy, Letter Analogy)
     * Classification / Odd One Out (Word Classification, Number Classification, Letter Classification)
     * Number Series (Missing Number Series, Wrong Number in Series)
     * Letter & Symbol Series (Alphabet Series, Continuous Pattern Series, Alphanumeric Series)
     * Coding-Decoding (Letter Coding, Number Coding, Reverse Place Value Coding, Substitution Coding)
     * Alphabet Test (Letter Pairs Problem, Word Rearrangement, Invariance, Vowel-Consonant Operations)
     * Word Formation & Dictionary Order
     * Order & Ranking (Positions from left/right/top/bottom, Midpoint, Total in row/column)
     * Direction & Distance (Turns, Angles/Rotation, Shadow, Shortest Distance)
     * Blood Relations (Family Tree, Coded Blood Relations, Indicating Form)
     * Venn Diagram (Logical Venn Diagrams, Geometric Venn Data Analysis)
     * Syllogism (Deductive Venn Logic: Statements with All, Some, No, Some Not)
     * Mathematical Operations (Interchange of Signs & Numbers, Balancing Equations via BODMAS)
     * Arithmetical Reasoning (Calculation-based reasoning, Age problems, Decimal comparisons)
     * Statement & Conclusion (Critical verbal reasoning deduction from statements)
     * Statement & Assumption
     * Statement & Arguments
     * Course of Action
     * Cause & Effect
     * Seating Arrangement (Linear Row North/South Facing, Circular In/Out Facing)
     * Missing Number / Matrix (Number puzzles, Grid/box matrix)
     * Clock & Calendar (Clock hands angles, Calendar day of week, Leap years)
     * Cube & Dice (Opposite faces, Unfolded/open dice)
     * Figure Counting (Counting triangles, squares, rectangles, straight lines)
     * Mirror Image & Water Image
     * Paper Folding & Cutting
     * Embedded Figure
     * Figure Completion
     * Non-Verbal Series & Analogy

     CRITICAL TOPIC RULES FOR REASONING:
     - NEVER assign Mathematics topics (e.g., "Number System") or General Awareness topics (e.g., "Static GK") to Reasoning questions.
     - Sequences ($a_1, a_2, a_3, \dots, ?$) and finding wrong number are "Number Series", NOT "Analogy".
     - Proportional comparisons ($A : B :: C : D$) are "Analogy".
     - Selecting the single odd/different item out of 4 options is "Classification / Odd One Out".
     - Counting letter pairs (like in REGULATION), vowel/consonant operations (like in OPTICAL), or reverse alphabetical sorting (like in TAMPLING) belong to "Alphabet Test", NOT "Coding-Decoding" or "Analogy".
     - Exchanging signs or numbers to satisfy arithmetic equations using BODMAS is "Mathematical Operations", NOT "Coding-Decoding".
     - Positions from ends, midway positions, or total flagpoles/students in a line is "Order & Ranking", NOT "Seating Arrangement".
     - Everyday statements followed by logical inferences are "Statement & Conclusion", NOT "Syllogism" (reserve "Syllogism" strictly for categorical All/Some/No Venn diagrams).

   - For Mathematics (Quantitative Aptitude):
     * Number System (Divisibility rules, Unit digit, Remainder theorem, Factors, Primes)
     * Simplification (VBODMAS, Surds & Indices, Algebraic fractions)
     * LCM & HCF
     * Percentage
     * Ratio & Proportion (Direct/Inverse, Proportional parts, Coin problems)
     * Partnership
     * Mixture & Alligation
     * Average
     * Profit, Loss & Discount (Cost/Selling/Marked Price, Successive discounts, Dishonest dealer)
     * Simple Interest
     * Compound Interest (Annual, Half-yearly, 8-monthly, Difference CI-SI, Installments)
     * Time & Work (Efficiency, Alternate days, Men-Women-Children formulas, Wages)
     * Pipes & Cisterns
     * Time, Speed & Distance (Relative speed, Average speed, Races, Police & Thief)
     * Trains (Crossing poles/platforms, Opposite/same direction)
     * Boats & Streams (Upstream, Downstream, Still water speed)
     * Algebra (Linear/Quadratic equations, Algebraic identities, Polynomials)
     * Geometry (Lines & Angles, Triangles, Circles, Tangents, Chords, Quadrilaterals)
     * Coordinate Geometry (Distance formula, Slopes, Equation of line)
     * Mensuration 2D (Area & perimeter of triangles, quadrilaterals, circles)
     * Mensuration 3D (Surface area & volume of cube, cuboid, cylinder, cone, sphere, frustum)
     * Trigonometry (Ratios, Identities, Complementary angles, Maxima & Minima)
     * Height & Distance (Elevation, Depression, Multi-point observations)
     * Statistics (Mean, Median, Mode, Standard Deviation, Variance)
     * Probability (Coins, Dice, Cards, Balls)
     * Data Interpretation (Bar graph, Pie chart, Line graph, Table chart, Histogram)

   - For English Comprehension:
     * Spotting Errors (Subject-Verb Agreement, Tenses, Articles, Prepositions, Conjunctions, Pronouns, Nouns, Adjectives, Adverbs, Modals, Conditionals)
     * Sentence Improvement (Phrase replacement & grammatical improvement)
     * Active & Passive Voice
     * Direct & Indirect Speech (Narration)
     * Fill in the Blanks (Single & Double fillers)
     * Cloze Test
     * Synonyms & Antonyms
     * Idioms & Phrases
     * One Word Substitution
     * Spelling Errors (Correctly spelt / Incorrectly spelt words)
     * Para Jumbles (PQRS Sentence rearrangement)
     * Reading Comprehension

   - For General Awareness:
     * Ancient History (Indus Valley, Vedic, Buddhism, Jainism, Mauryas, Guptas, South Indian Dynasties)
     * Medieval History (Delhi Sultanate, Mughals, Marathas, Vijayanagar, Bhakti/Sufi)
     * Modern History (East India Company, Revolt of 1857, INC, National Freedom Movement, Viceroys)
     * Indian Polity & Constitution (Preamble, Fundamental Rights & Duties, DPSP, President, Parliament, Judiciary, Panchayati Raj, Amendments)
     * Physical Geography (Earth structure, Atmosphere, Ocean currents, Continents)
     * Indian Drainage & Physiography (Himalayas, Rivers, Tributaries, Waterfalls, Lakes)
     * Indian Climate & Soil (Monsoon, Soil types, Agriculture & Crops)
     * National Parks & Environment (Sanctuaries, Biosphere reserves, Ramsar sites, Biodiversity)
     * World Geography
     * Macroeconomics & National Income (GDP, GNP, Inflation, Five Year Plans)
     * Banking & Monetary Policy (RBI, Repo rate, Monetary tools)
     * Fiscal Policy & Budget (Deficit, Taxes, GST, Union Budget)
     * Microeconomics & Markets (Demand, Supply, Market types)
     * Government Schemes & Policies
     * Physics (Mechanics, Optics, Electricity, Sound, Thermodynamics, Units)
     * Chemistry (Periodic table, Acids & Bases, Metals/Non-metals, Everyday chemistry)
     * Biology (Cell, Human physiology, Plant physiology, Diseases & Vitamins, Genetics)
     * Folk & Classical Dances
     * Music & Musical Instruments (Gharanas, Eminent exponents)
     * Festivals & Fairs
     * Temples, Monuments & Heritage Sites (UNESCO sites)
     * Books & Authors
     * Awards & Honours (Bharat Ratna, Padma awards, Gallantry, Nobel, Literary)
     * Sports & Trophies (Tournaments, Players, Terminology)
     * Census & Demographics (2011 Census)
     * Important Days & Themes
     * International Organisations (UN, WHO, IMF, World Bank, WTO, BRICS)
     * National & International Current Affairs

2. "subtopic": Classify strictly into a standard, concise canonical subtopic for that chapter (max 6-7 standard categories per chapter). For example:
   - For Profit & Loss: "Marked Price & Discounts", "Dishonest Dealer & False Weights", "Basic CP, SP & Profit/Loss%", "Equal SP & CP Relations", "Quantity & Article Variations", or "Successive Transactions".
   - For Mensuration 3D: "Cylinder (Solid & Hollow)", "Sphere & Hemisphere", "Cone & Frustum", "Cube & Cuboid", "Prism & Pyramid", or "Melting & Conversion of Solids".
   - For Active & Passive Voice: "Modal Auxiliaries", "Passive to Active Conversion", "Tense Conversions", "Infinitives & Gerunds", "Interrogative Sentences", or "Imperative Sentences".
   - For other topics, pick the recognized standard category for that chapter (keep it 2 to 4 words, never write full sentences as subtopics).
3. "conceptTested": A concise 1-sentence note of the exact mathematical theorem, grammatical rule, formula, or logical deduction tested (e.g. "Tangent-Secant Theorem: PT² = PA × PB", "Inversion of auxiliary verb after negative adverbials (Hardly/Scarcely)", "Cyclic quadrilateral opposite angles sum = 180°").
4. "question": Clean and format the question prompt:
   - Always enclose all mathematical expressions, variables, formulas, equations, powers, and fractions in standard dollar signs ($...$ for inline math, $$...$$ for display equations). Never leave math expressions in raw unformatted text.
   - ALGEBRA: Always format powers with carets inside math: $x^2$, $y^3$, $a^4$, $250x^3$, $270xy^2$, $(x + y)^3$. Format fractional powers and roots as $\sqrt{x}$, $\sqrt[3]{x}$, or $x^{1/3}$. Never write x2, y3, or root(x).
   - SIMPLIFICATION & FRACTIONS (STRICT: NO TeX \\over): Always use standard LaTeX \\frac{numerator}{denominator} (e.g. $\\frac{21}{22}$, $\\frac{16}{25}$). NEVER output TeX "\\over", "\\\\over", or "\\(a\\over b\\)". Use proper math symbols: division $\\div$, multiplication $\\times$, plus/minus $\\pm$.
   - PERCENTAGE & MIXED FRACTIONS: Combine mixed fractions and percentages into a single math token like $30\\frac{10}{13}\\%$ or $32\\frac{10}{13}\\%$. In LaTeX, "%" is a comment delimiter, so ALWAYS escape "%" inside $...$ as "\\%" (e.g. $44.44\\%$, $P\\%$, $(x + y + \\frac{xy}{100})\\%$).
   - NO SCRAPER QUOTES: Never output literal backslash quotes like \\"A\\" or \\"word\\" in natural text. Write clean quotes: "A" or 'A'.
   - UNITS & EXPONENTS: Format measurement units with clean Unicode superscripts: cm², cm³, m², m³, km². Never output broken text like "cm\\n3", "cm 3", or "cm^2".
   - MULTI-LINE EQUATIONS: If tag-scraped math splits equations across vertical lines (numerator, line break, denominator), merge them back into a single clean horizontal equation before generating JSON.
   - Strip any leaked option choices that were pasted at the end of the question text.
   - Remove residual platform noise (like "Reattempt mode is Off", "Marks +2", "Report", "Save", language headers).
   - For Matrix / Number Grid / Missing Number questions: If numbers/items are listed vertically or in an unstructured plain list (e.g. 5 \n 7 \n 100 \n 8 \n 9 \n 181 \n 11 \n 10 \n ?), format them into a clean Markdown table with clear rows and columns representing the grid:
     | 5 | 7 | 100 |
     | 8 | 9 | 181 |
     | 11 | 10 | ? |
     Always classify the topic strictly as "Missing Number / Matrix".
5. "solution": Clean up the solution explanation (remove Hindi translation headers, footer UI buttons like "Previous/Next/Review", feedback surveys). Keep equations readable with standard LaTeX math ($...$). Ensure all fractions use \\frac and mixed percentages use $30\\frac{10}{13}\\%$.
6. "correctOption": If the provided correctOption is "N/A", unknown, or invalid, analyze the question, options, and solution to determine the true correct option letter ("A", "B", "C", or "D"). If already a valid letter ("A", "B", "C", or "D"), confirm or correct it.
7. "options": Clean and repair the 4 options (A, B, C, D):
   - Apply the same LaTeX math rules to options: format fractions as $\\frac{a}{b}$ (never \\over), mixed percentages as $30\\frac{10}{13}\\%$, powers as $x^2$, $y^3$.
   - If any option is malformed, blank, 'N/A', contains repetitive labels (e.g. 'Option 1: Option 1'), has leaked question text, or has corrupted mathematical/LaTeX formatting, repair and restore the clean option text.
   - If options are completely missing or corrupted, deduce the 4 sensible answer choices from the question, problem context, and solution (ensuring the correct option letter strictly corresponds to the solution's answer).
   - Strip leading prefixes like "A.", "B.", "Option A:", "(a)", "(b)" from each option value.
   - Ensure all 4 options A, B, C, and D are returned cleanly.

CRITICAL JSON FORMAT RULE:
Ensure all double-quotes (") and backslashes (\\) inside string values are properly escaped. In particular, any LaTeX or mathematical backslashes (like \\frac, \\sqrt, \\alpha, \\div, \\times) MUST be double-escaped as \\\\frac, \\\\sqrt, etc. Do not output raw unescaped backslashes.

Questions to process:
${chunkQuestions.map((q, idx) => `[${idx}]
Subject: ${q.subject || q.section || "General"}
Current Correct Option: ${q.correctOption || "N/A"}
Question Text:
${q.questionText || q.question || ""}
Options:
A: ${q.options?.A || q.options?.a || ""}
B: ${q.options?.B || q.options?.b || ""}
C: ${q.options?.C || q.options?.c || ""}
D: ${q.options?.D || q.options?.d || ""}
Solution:
${q.solution || ""}
`).join("\n---\n")}

Return ONLY a valid JSON array of ${chunkQuestions.length} objects:
[
  {
    "topic": "Main Topic Name",
    "subtopic": "Granular Subtopic Name",
    "conceptTested": "Exact theorem, rule, or formula tested",
    "question": "Cleaned & correctly formatted question text",
    "options": {
      "A": "Cleaned option A text",
      "B": "Cleaned option B text",
      "C": "Cleaned option C text",
      "D": "Cleaned option D text"
    },
    "solution": "Cleaned solution text",
    "correctOption": "A"
  }
]`;

      const batchNum = Math.floor(c / CHUNK_SIZE) + 1;
      const totalBatches = Math.ceil(toProcessIndices.length / CHUNK_SIZE);
      let batchSuccess = false;
      let lastBatchError: any = null;

      for (let attempt = 1; attempt <= 2 && !batchSuccess; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: promptText,
            config: { responseMimeType: "application/json" }
          });

          const rawText = response.text || "[]";
          const parsed = parseGeminiJsonArray(rawText);

          if (!Array.isArray(parsed) || parsed.length !== chunkIndices.length) {
            throw new Error(`Item count mismatch (Expected ${chunkIndices.length}, got ${parsed?.length || 0})`);
          }

          parsed.forEach((item, idx) => {
            const originalIdx = chunkIndices[idx];
            const originalQ = questions[originalIdx];
            const cleanedOpts = item.options || {};
            const optA = (cleanedOpts.A || cleanedOpts.a || originalQ.options?.A || originalQ.options?.a || "").trim();
            const optB = (cleanedOpts.B || cleanedOpts.b || originalQ.options?.B || originalQ.options?.b || "").trim();
            const optC = (cleanedOpts.C || cleanedOpts.c || originalQ.options?.C || originalQ.options?.c || "").trim();
            const optD = (cleanedOpts.D || cleanedOpts.d || originalQ.options?.D || originalQ.options?.d || "").trim();

            const finalTopic = (item.topic || originalQ.topic || originalQ.subject || "General").trim();
            const rawSub = (item.subtopic || item.topic || originalQ.subtopic || originalQ.topic || "").trim();
            const qText = (item.question || originalQ.questionText || originalQ.question || "").trim();
            const canonicalSub = normalizeSubtopic(finalTopic, rawSub, qText);

            results[originalIdx] = {
              topic: finalTopic,
              subtopic: canonicalSub,
              conceptTested: (item.conceptTested || originalQ.conceptTested || "").trim(),
              questionText: qText,
              options: {
                A: optA,
                B: optB,
                C: optC,
                D: optD,
                a: optA,
                b: optB,
                c: optC,
                d: optD
              },
              solution: (item.solution || originalQ.solution || "").trim(),
              correctOption: (item.correctOption || originalQ.correctOption || "A").toUpperCase().trim()
            };
          });

          batchSuccess = true;
        } catch (batchErr: any) {
          lastBatchError = batchErr;
          if (attempt === 1) {
            console.warn(`[AI Processor] ⚠️ Batch ${batchNum}/${totalBatches} attempt 1 failed (${batchErr.message}). Retrying once...`);
            await new Promise(r => setTimeout(r, 1200));
          }
        }
      }

      if (!batchSuccess) {
        console.warn(`[AI Processor] ⚠️ Batch ${batchNum}/${totalBatches} failed after 2 attempts: ${lastBatchError?.message || lastBatchError}. Preserving original question data for this batch so import is not halted.`);
        chunkIndices.forEach((originalIdx) => {
          const originalQ = questions[originalIdx];
          results[originalIdx] = {
            topic: (originalQ.topic || originalQ.subject || "General").trim(),
            subtopic: (originalQ.subtopic || originalQ.topic || "").trim(),
            conceptTested: (originalQ.conceptTested || "").trim(),
            questionText: (originalQ.questionText || originalQ.question || "").trim(),
            solution: (originalQ.solution || "").trim(),
            correctOption: (originalQ.correctOption || "A").toUpperCase().trim()
          };
        });
      }
    }

    console.log(`[AI Processor] ✅ Successfully refined & classified all ${toProcessIndices.length} questions with Gemini!`);
    return results;
  } catch (err: any) {
    console.error(`[AI Processor] ❌ AI Processing failed. Halting import without saving any questions:`, err?.message || err);
    throw err;
  }
}

// Universal status normalizer across platforms (Testbook, MockMatrix, Oliveboard, etc.)
function normalizeQuestionStatus(q: any): {
  isCorrect: boolean;
  isIncorrect: boolean;
  isUnattempted: boolean;
  isSlow: boolean;
  canonicalStatus: "Correct" | "Correct (Slow)" | "Incorrect" | "Unattempted";
} {
  const statusStr = String(q.status || q.userStatus || q.result || "").toLowerCase().trim();
  const userAns = String(q.chosenOption || q.userAnswer || q.userOption || q.markedOption || "").trim().toLowerCase();
  const correctAns = String(q.correctOption || q.answer || q.key || "").trim().toLowerCase();

  const isExplicitUnattempted =
    statusStr.includes("unattempt") ||
    statusStr.includes("skip") ||
    statusStr.includes("not_attempted") ||
    statusStr.includes("left") ||
    q.isAttempted === false ||
    !userAns ||
    userAns === "-" ||
    userAns === "none" ||
    userAns === "null";

  const isExplicitSlow =
    statusStr.includes("slow") ||
    statusStr.includes("speed") ||
    q.isSlow === true;

  const isExplicitWrong =
    statusStr.includes("wrong") ||
    statusStr.includes("incorrect") ||
    q.isCorrect === false;

  const isExplicitCorrect =
    (statusStr.includes("correct") || statusStr.includes("right") || q.isCorrect === true) &&
    !isExplicitWrong;

  let isUnattempted = false;
  let isIncorrect = false;
  let isCorrect = false;

  if (isExplicitUnattempted) {
    isUnattempted = true;
  } else if (isExplicitWrong) {
    isIncorrect = true;
  } else if (isExplicitCorrect) {
    isCorrect = true;
  } else if (userAns && correctAns) {
    if (userAns === correctAns) {
      isCorrect = true;
    } else {
      isIncorrect = true;
    }
  } else {
    isIncorrect = true;
  }

  const userTime = Number(q.userTime || q.timeTaken || 0);
  const avgTime = Number(q.avgTime || 0);
  const isSlow = isExplicitSlow || (isCorrect && avgTime > 0 && userTime > avgTime * 1.5 && userTime >= 60);

  let canonicalStatus: "Correct" | "Correct (Slow)" | "Incorrect" | "Unattempted";
  if (isUnattempted) {
    canonicalStatus = "Unattempted";
  } else if (isIncorrect) {
    canonicalStatus = "Incorrect";
  } else if (isSlow) {
    canonicalStatus = "Correct (Slow)";
  } else {
    canonicalStatus = "Correct";
  }

  return { isCorrect, isIncorrect, isUnattempted, isSlow, canonicalStatus };
}

// Compute Mock Score & Accuracy Report
function computeMockScoreReport(rawList: any[], mockTitle?: string, preferredId?: string, preferredPlatform?: string): any {
  const subjectGroups: Record<string, any[]> = {
    Reasoning: [],
    "General Awareness": [],
    Mathematics: [],
    English: [],
    "Computer Knowledge": []
  };

  rawList.forEach(q => {
    const rawSubject = q.subject || q.section;
    const { name } = inferSubject(rawSubject, q, undefined, mockTitle);
    if (subjectGroups[name]) {
      subjectGroups[name].push(q);
    }
  });

  const activeSubjects = Object.keys(subjectGroups).filter(k => subjectGroups[k].length > 0);

  const detectedCandidate = rawList.find(q => q.testName || q.title || q.test_name)?.testName ||
                            rawList.find(q => q.testName || q.title || q.test_name)?.title ||
                            rawList.find(q => q.testName || q.title || q.test_name)?.test_name;
  const isGeneric = !detectedCandidate || /^n\/?a(\s*\(.*\))?$/i.test(String(detectedCandidate).trim()) || /^test$/i.test(String(detectedCandidate).trim());
  const detectedFromQuestions = isGeneric ? "" : String(detectedCandidate).trim();
  const rawTitle = ((mockTitle && mockTitle.trim()) || detectedFromQuestions || (detectedCandidate ? String(detectedCandidate).trim() : "")).toLowerCase();

  // Tier 2 Detection
  const isTier2 = /tier\s*(2|ii)\b/i.test(rawTitle) || subjectGroups["Computer Knowledge"].length > 0;

  // Smart Detection:
  // If metadata or title indicates sectional, treat as sectional
  const hasSectionalMeta = rawList.some(q => String(q.testType || q.test_type || "").toLowerCase() === "sectional");
  const isExplicitSectional = (
    hasSectionalMeta ||
    /sectional|chapter|topic|subject\s*test|\b(quant|english|reasoning|gk|ga|general awareness|maths?|computer)\s*(sectional|test|mock)?\b/i.test(rawTitle)
  ) && !/full\s*(test|mock|length)/i.test(rawTitle);

  // If title explicitly has "full test", "full mock", "tier 1", "tier-1", etc., treat as full mock
  const titleIndicatesFull = /full\s*(test|mock|length)|tier\s*[-_ ]*(1|2|i|ii)\b|cgl\s*(prelims|tier)/i.test(rawTitle);

  // Dominant Subject Analysis: if a subject has >= 70% of questions in a test with < 50 items, it is a sectional test
  const sortedSubjects = Object.entries(subjectGroups).sort((a, b) => b[1].length - a[1].length);
  const dominantSubEntry = sortedSubjects[0];
  const dominantSubject = dominantSubEntry ? dominantSubEntry[0] : "General";
  const dominantCount = dominantSubEntry ? dominantSubEntry[1].length : 0;
  const isDominantSectional = rawList.length < 50 && (dominantCount / Math.max(1, rawList.length)) >= 0.70;

  const isFullMock = (isExplicitSectional || isDominantSectional)
    ? false
    : (titleIndicatesFull || (activeSubjects.length >= 2 && rawList.length >= 50) || rawList.length >= 70);

  // If sectional test with a clear dominant subject, consolidate any stray minority questions
  if (!isFullMock && (isDominantSectional || isExplicitSectional) && activeSubjects.length > 1) {
    for (const [subName, qList] of Object.entries(subjectGroups)) {
      if (subName !== dominantSubject && qList.length > 0) {
        subjectGroups[dominantSubject].push(...qList);
        subjectGroups[subName] = [];
      }
    }
  }

  const effectiveActiveSubjects = Object.keys(subjectGroups).filter(k => subjectGroups[k].length > 0);
  const mockType: "full" | "sectional" = isFullMock ? "full" : "sectional";

  const sections: Record<string, any> = {};
  let totalCorrect = 0;
  let totalWrong = 0;
  let totalUnattempted = 0;
  let totalScore = 0;
  let meritScore = 0;
  let computerScore = 0;

  const subjectsToProcess = isFullMock
    ? (isTier2 ? ["Mathematics", "Reasoning", "English", "General Awareness", "Computer Knowledge"] : ["Reasoning", "General Awareness", "Mathematics", "English"])
    : effectiveActiveSubjects;

  const markPerCorrect = isTier2 ? 3 : 2;
  const markPerWrong = isTier2 ? 1 : 0.5;

  for (const sub of subjectsToProcess) {
    const qList = subjectGroups[sub] || [];
    let wrong = 0;
    let unattempted = 0;
    let correct = 0;
    let hasExplicitCorrect = false;

    qList.forEach(q => {
      const { isCorrect: qCorrect, isIncorrect: qWrong, isUnattempted: qUnatt } = normalizeQuestionStatus(q);
      if (qCorrect && !qWrong) {
        correct++;
        hasExplicitCorrect = true;
      } else if (qWrong) {
        wrong++;
      } else if (qUnatt) {
        unattempted++;
      } else {
        wrong++;
      }
    });

    let standardTotal = 25;
    if (isTier2) {
      if (sub === "Mathematics" || sub === "Reasoning") standardTotal = 30;
      else if (sub === "English") standardTotal = 45;
      else if (sub === "General Awareness") standardTotal = 25;
      else if (sub === "Computer Knowledge") standardTotal = 20;
    }

    if (!hasExplicitCorrect || qList.length < standardTotal) {
      correct = Math.max(0, standardTotal - wrong - unattempted);
    }

    const sectionScore = Math.round(((correct * markPerCorrect) - (wrong * markPerWrong)) * 10) / 10;
    const attempted = correct + wrong;
    const accuracy = attempted > 0 ? Math.round((correct / attempted) * 1000) / 10 : 0;

    totalCorrect += correct;
    totalWrong += wrong;
    totalUnattempted += unattempted;

    if (sub === "Computer Knowledge") {
      computerScore += sectionScore;
    } else {
      meritScore += sectionScore;
    }
    totalScore += sectionScore;

    const key = sub === "General Awareness" ? "generalAwareness" : sub === "Mathematics" ? "mathematics" : sub === "Computer Knowledge" ? "computer" : sub.toLowerCase();
    sections[key] = {
      total: standardTotal,
      correct,
      wrong,
      unattempted,
      score: sectionScore,
      accuracy
    };
  }

  const totalQuestions = isFullMock ? (isTier2 ? 150 : 100) : (subjectsToProcess.length * (isTier2 ? 30 : 25));
  const maxMarks = isTier2 ? 390 : (totalQuestions * 2);
  const totalAttempted = totalCorrect + totalWrong;
  const overallAccuracy = totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 1000) / 10 : 0;

  const now = new Date();
  const dateStr = now.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  const title = (mockTitle && mockTitle.trim()) || detectedFromQuestions || (isFullMock ? (isTier2 ? `Tier II Full Mock - ${dateStr}` : `Full Mock - ${dateStr}`) : `${effectiveActiveSubjects[0] || dominantSubject || "Sectional"} Mock - ${dateStr}`);

  const detectedPlatform = preferredPlatform ||
                           rawList.find(q => q.platform)?.platform ||
                           (title.toLowerCase().includes("testbook") ? "Testbook" :
                            title.toLowerCase().includes("oliveboard") ? "Oliveboard" :
                            title.toLowerCase().includes("mockmatrix") ? "MockMatrix" : "General");

  const id = (preferredId && String(preferredId).trim()) || ("mock_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7));

  return {
    id,
    title,
    platform: detectedPlatform,
    type: mockType,
    tier: isTier2 ? "tier2" : "tier1",
    subject: isFullMock ? undefined : (effectiveActiveSubjects[0] || dominantSubject || "General"),
    date: now.toISOString(),
    totalQuestions,
    maxMarks,
    totalScore: isTier2 ? Math.round(meritScore * 10) / 10 : Math.round(totalScore * 10) / 10,
    meritScore: isTier2 ? Math.round(meritScore * 10) / 10 : undefined,
    computerScore: isTier2 ? Math.round(computerScore * 10) / 10 : undefined,
    overallAccuracy,
    totalCorrect,
    totalWrong,
    totalUnattempted,
    sections
  };
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(cors());
  app.use(express.json({ limit: "50mb" }));

  // API Routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", message: "SSC CGL Backend is running" });
  });

  // Local Disk Persistence (local-data/*.json) - survives browser cache clears
  const LOCAL_DATA_DIR = path.join(process.cwd(), "local-data");
  const ALLOWED_BUCKETS = new Set([
    "results",
    "bookmarks",
    "rca",
    "bank",
    "deleted_questions",
    "mistakes",
    "notes"
  ]);
  if (!fs.existsSync(LOCAL_DATA_DIR)) {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  }

  const writeBucketAtomic = (bucket: string, data: unknown) => {
    if (!fs.existsSync(LOCAL_DATA_DIR)) {
      fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    }
    const target = path.join(LOCAL_DATA_DIR, `${bucket}.json`);
    const tmp = path.join(LOCAL_DATA_DIR, `.${bucket}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, target);
  };

  app.get("/api/local-store/:bucket", (req, res) => {
    try {
      const { bucket } = req.params;
      if (!ALLOWED_BUCKETS.has(bucket)) {
        return res.status(400).json({ error: "Invalid bucket" });
      }
      const target = path.join(LOCAL_DATA_DIR, `${bucket}.json`);
      if (!fs.existsSync(target)) {
        return res.json({ data: null });
      }
      const raw = fs.readFileSync(target, "utf8");
      return res.json({ data: JSON.parse(raw) });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.put("/api/local-store/:bucket", (req, res) => {
    try {
      const { bucket } = req.params;
      if (!ALLOWED_BUCKETS.has(bucket)) {
        return res.status(400).json({ error: "Invalid bucket" });
      }
      writeBucketAtomic(bucket, req.body?.data ?? null);
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.patch("/api/local-store/:bucket", (req, res) => {
    try {
      const { bucket } = req.params;
      if (!ALLOWED_BUCKETS.has(bucket)) {
        return res.status(400).json({ error: "Invalid bucket" });
      }
      const key = String(req.body?.key || "");
      if (!key) {
        return res.status(400).json({ error: "Missing key" });
      }
      const target = path.join(LOCAL_DATA_DIR, `${bucket}.json`);
      let current: Record<string, unknown> = {};
      if (fs.existsSync(target)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            current = parsed;
          }
        } catch {}
      }
      current[key] = req.body?.value ?? null;
      writeBucketAtomic(bucket, current);
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/local-store-export", (_req, res) => {
    try {
      const bundle: Record<string, unknown> = { exportedAt: new Date().toISOString() };
      for (const bucket of ALLOWED_BUCKETS) {
        const target = path.join(LOCAL_DATA_DIR, `${bucket}.json`);
        if (fs.existsSync(target)) {
          try {
            bundle[bucket] = JSON.parse(fs.readFileSync(target, "utf8"));
          } catch {}
        }
      }
      const dateStr = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Disposition", `attachment; filename="sankalp-backup-${dateStr}.json"`);
      res.setHeader("Content-Type", "application/json");
      return res.send(JSON.stringify(bundle, null, 2));
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Fast Aggregated Subject & Question Bank Data
  app.get("/api/subject-data", subjectDataHandler);

  // Fast Aggregated Bundled Mock Questions
  app.get("/api/bundled-mock-questions", bundledMockQuestionsHandler);

  // Individual Mock Questions File
  app.get("/api/mock-questions/:id", (req, res) => {
    try {
      const qDir = path.join(process.cwd(), "src", "data", "mock_questions");
      const filePath = path.join(qDir, `${req.params.id}.json`);
      if (fs.existsSync(filePath)) {
        res.setHeader("Content-Type", "application/json");
        return res.sendFile(filePath);
      }
      return res.status(404).json({ error: "Mock questions not found" });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Gemini AI Chatbot Endpoint (Same handler as Vercel serverless)
  app.post("/api/chat", chatHandler);

  // Gemini AI SRS Anki Card Generator Endpoint
  app.post("/api/srs/generate-cards", srsGenerateHandler);

  // Automated Mock Error Import Endpoint
  app.post("/api/mock-import", async (req, res) => {
    try {
      const payload = req.body;
      let rawList: any[] = [];

      if (Array.isArray(payload)) {
        rawList = payload;
      } else if (payload && typeof payload === "object") {
        if (Array.isArray(payload.data)) rawList = payload.data;
        else if (Array.isArray(payload.questions)) rawList = payload.questions;
        else {
          // Check if it's a section map like { "General Intelligence and Reasoning": [...], "Quantitative Aptitude": [...] }
          const values = Object.values(payload);
          if (values.length > 0 && values.every(v => Array.isArray(v))) {
            rawList = values.flat();
          }
        }
      }

      if (!rawList || rawList.length === 0) {
        return res.status(400).json({ error: "No questions in payload" });
      }

      console.log(`[Mock Import] Received ${rawList.length} questions. Classifying topics & refining structure...`);

      // 1. Run AI topic classification, structure cleaning, and N/A answer resolution
      const enriched = await classifyAndRefineBatchWithAI(rawList);

      // 2. Group incoming questions by normalized subject
      const subjectMap: Record<string, any[]> = {};

      rawList.forEach((q, idx) => {
        const rawSubject = q.subject || q.section;
        const { name, file } = inferSubject(rawSubject, q, enriched[idx], payload.title || payload.testName || payload.name);
        if (!subjectMap[file]) subjectMap[file] = [];
        subjectMap[file].push({
          raw: q,
          subjectName: name,
          enriched: enriched[idx]
        });
      });

      // 2.5 Calculate Mock Score Report early so mockId is available for error indexing
      let calculatedReport: any = null;
      try {
        calculatedReport = computeMockScoreReport(
          rawList,
          payload.title || payload.testName || payload.name,
          payload.id,
          payload.platform
        );
      } catch (repErr) {
        console.error("[Mock Import] Error generating score report early:", repErr);
      }

      const resultsSummary: Record<string, number> = {};
      const mockDir = path.join(process.cwd(), "src", "data", "mock_errors");

      // 3. Update each subject file
      for (const [fileName, items] of Object.entries(subjectMap)) {
        const filePath = path.join(mockDir, fileName);
        let chapters: any[] = [];

        if (fs.existsSync(filePath)) {
          try {
            chapters = JSON.parse(fs.readFileSync(filePath, "utf-8"));
          } catch (e) {
            chapters = [];
          }
        }

        const subjectName = items[0].subjectName;
        const subjectId = fileName.replace(".json", "");

        // Configure buckets per subject
        if (subjectName === "Mathematics" || subjectName === "Reasoning" || subjectName === "Computer Knowledge") {
          // 3 Buckets for Math, Reasoning & Computer Knowledge
          if (!chapters.some(c => c.chapter_title === "Speed Issue")) {
            chapters.push({ chapter_num: 1, chapter_title: "Speed Issue", subject: subjectName, subject_id: subjectId, questions: [] });
          }
          if (!chapters.some(c => c.chapter_title === "Unattempted")) {
            chapters.push({ chapter_num: 2, chapter_title: "Unattempted", subject: subjectName, subject_id: subjectId, questions: [] });
          }
          if (!chapters.some(c => c.chapter_title === "Wrong")) {
            chapters.push({ chapter_num: 3, chapter_title: "Wrong", subject: subjectName, subject_id: subjectId, questions: [] });
          }
        } else if (subjectName === "General Awareness") {
          // 2 Buckets for GK (Unattempted & Wrong, no Speed Issue)
          // Remove any legacy Speed Issue from GK
          chapters = chapters.filter(c => c.chapter_title !== "Speed Issue");
          if (!chapters.some(c => c.chapter_title === "Unattempted")) {
            chapters.push({ chapter_num: 1, chapter_title: "Unattempted", subject: subjectName, subject_id: subjectId, questions: [] });
          }
          if (!chapters.some(c => c.chapter_title === "Wrong")) {
            chapters.push({ chapter_num: 2, chapter_title: "Wrong", subject: subjectName, subject_id: subjectId, questions: [] });
          }
        } else if (subjectName === "English") {
          // 1 Bucket for English (Mock Errors)
          // Consolidate any multiple chapters into single "Mock Errors" chapter
          const allEnglishQuestions = chapters.flatMap(c => c.questions || []);
          chapters = [{
            chapter_num: 1,
            chapter_title: "Mock Errors",
            subject: subjectName,
            subject_id: subjectId,
            questions: allEnglishQuestions
          }];
        }

        // Sort chapters
        chapters.sort((a, b) => (a.chapter_num || 0) - (b.chapter_num || 0));

        let addedCount = 0;

        for (const item of items) {
          const q = item.raw;
          const { isCorrect, isIncorrect, isUnattempted, isSlow, canonicalStatus } = normalizeQuestionStatus(q);

          // Skip clean correct questions that are not slow - mock_errors is exclusively for errors, unattempted, and slow questions
          if (isCorrect && !isIncorrect && !isSlow && !isUnattempted) {
            continue;
          }

          let targetTitle = "Wrong";

          if (subjectName === "Mathematics" || subjectName === "Reasoning" || subjectName === "Computer Knowledge") {
            if (isSlow) {
              targetTitle = "Speed Issue";
            } else if (isUnattempted) {
              targetTitle = "Unattempted";
            } else {
              targetTitle = "Wrong";
            }
          } else if (subjectName === "General Awareness") {
            if (isUnattempted) {
              targetTitle = "Unattempted";
            } else {
              targetTitle = "Wrong";
            }
          } else if (subjectName === "English") {
            targetTitle = "Mock Errors";
          }

          let targetChapter = chapters.find(c => c.chapter_title === targetTitle);
          if (!targetChapter) {
            targetChapter = chapters[0];
          }

          const enr = item.enriched || {};
          let qText = (enr.question || enr.questionText || q.questionText || q.question || "").trim();
          qText = qText.replace(/^(Mathematical Abilities|Reasoning and General Intelligence|English|Computer Knowledge|Quantitative Aptitude|General Intelligence|General Awareness)\s*\n+/i, '').trim();
          if (!qText) continue;

          const qId = generateQuestionId(subjectName, qText);

          // Prevent exact duplicates in the target chapter (by id or text)
          const isDuplicate = targetChapter.questions.some((existing: any) =>
            (existing.id && existing.id === qId) ||
            (existing.question && existing.question.trim().toLowerCase() === qText.toLowerCase())
          );

          if (!isDuplicate) {
            const rawAns = enr.correctOption || q.correctOption || q.answer || "a";
            const cleanAns = rawAns.toLowerCase().trim();

            const assignedTopic = (() => {
              let t = (enr.topic || q.topic || "General").trim();
              const s = (enr.subtopic || q.subtopic || "").trim();
              if ((t === "English Comprehension" || t === "English") && s && s !== "English Comprehension" && s !== "English") {
                t = s;
              }
              return t;
            })();
            const canonicalSub = normalizeSubtopic(assignedTopic, enr.subtopic || q.subtopic || enr.topic, qText);

              const newQ = {
                id: qId,
                q_num: targetChapter.questions.length + 1,
                mockId: calculatedReport ? calculatedReport.id : (payload.id || null),
                testId: calculatedReport ? calculatedReport.id : (payload.id || null),
                testName: q.testName || payload.title || payload.testName || calculatedReport?.title,
                platform: q.platform || payload.platform || calculatedReport?.platform || 'General',
                status: q.status || canonicalStatus,
                chosenOption: q.chosenOption || null,
                correctOption: (enr.correctOption || q.correctOption || cleanAns).toUpperCase(),
                userTime: q.userTime || null,
                avgTime: q.avgTime || null,
                question: cleanQuestionText(qText),
                options: {
                  a: cleanQuestionText(enr.options?.a || enr.options?.A || q.options?.A || q.options?.a || ""),
                  b: cleanQuestionText(enr.options?.b || enr.options?.B || q.options?.B || q.options?.b || ""),
                  c: cleanQuestionText(enr.options?.c || enr.options?.C || q.options?.C || q.options?.c || ""),
                  d: cleanQuestionText(enr.options?.d || enr.options?.D || q.options?.D || q.options?.d || "")
                },
                answer: cleanAns,
                solution: cleanSolutionText(enr.solution || q.solution || ""),
                image: q.image || enr.image || null,
                topic: assignedTopic,
                subtopic: canonicalSub,
                conceptTested: enr.conceptTested || q.conceptTested || "",
                tags: {
                  topic: assignedTopic,
                  subtopic: canonicalSub,
                  conceptTested: enr.conceptTested || q.conceptTested || "",
                  difficulty: isSlow ? "hard" : "medium"
                }
              };

            targetChapter.questions.push(newQ);
            addedCount++;
          }
        }

        fs.writeFileSync(filePath, JSON.stringify(chapters, null, 2), "utf-8");
        resultsSummary[subjectName] = addedCount;
      }

      // 4. Save Mock Score Report and raw questions
      if (calculatedReport) {
        try {
          const mockReportPath = path.join(process.cwd(), "src", "data", "mock_reports.json");
          let existingReports: any[] = [];
          if (fs.existsSync(mockReportPath)) {
            try {
              existingReports = JSON.parse(fs.readFileSync(mockReportPath, "utf-8"));
            } catch {
              existingReports = [];
            }
          }
          const isDuplicateReport = existingReports.some(r => 
            (payload.id && r.id === payload.id) ||
            (r.title === calculatedReport.title && r.type === calculatedReport.type && r.totalScore === calculatedReport.totalScore && r.totalCorrect === calculatedReport.totalCorrect && r.totalWrong === calculatedReport.totalWrong)
          );
          if (!isDuplicateReport) {
            existingReports.unshift(calculatedReport);
            fs.writeFileSync(mockReportPath, JSON.stringify(existingReports, null, 2), "utf-8");
            console.log(`[Mock Import] Mock Score Report saved: ${calculatedReport.title} (Score: ${calculatedReport.totalScore}/${calculatedReport.maxMarks})`);
          } else {
            console.log(`[Mock Import] Skipped duplicate score report for: ${calculatedReport.title}`);
          }

          // Also save mock questions to mock_questions with topic, subtopic & conceptTested
          try {
            const enrichedMasterList = rawList.map((q, idx) => {
              const enr: any = enriched[idx] || {};
              const rawAns = enr.correctOption || q.correctOption || q.answer || "a";
              const cleanAns = rawAns.toLowerCase().trim();
              const masterTopic = enr.topic || q.topic || "General";
              const masterSubtopic = normalizeSubtopic(masterTopic, enr.subtopic || q.subtopic || enr.topic, enr.question || q.questionText || q.question);
              const { name: detectedSub } = inferSubject(q.subject || q.section, q, enr, payload.title || payload.testName || payload.name);
              return {
                ...q,
                subject: detectedSub,
                section: detectedSub,
                mockId: calculatedReport.id,
                testId: calculatedReport.id,
                testName: q.testName || payload.title || payload.testName,
                platform: q.platform || payload.platform || 'General',
                topic: masterTopic,
                subtopic: masterSubtopic,
                conceptTested: enr.conceptTested || q.conceptTested || "",
                questionText: cleanQuestionText(enr.question || enr.questionText || q.questionText || q.question),
                question: cleanQuestionText(enr.question || enr.questionText || q.questionText || q.question),
                options: {
                  A: cleanQuestionText(enr.options?.A || enr.options?.a || q.options?.A || q.options?.a || ""),
                  B: cleanQuestionText(enr.options?.B || enr.options?.b || q.options?.B || q.options?.b || ""),
                  C: cleanQuestionText(enr.options?.C || enr.options?.c || q.options?.C || q.options?.c || ""),
                  D: cleanQuestionText(enr.options?.D || enr.options?.d || q.options?.D || q.options?.d || ""),
                  a: cleanQuestionText(enr.options?.a || enr.options?.A || q.options?.a || q.options?.A || ""),
                  b: cleanQuestionText(enr.options?.b || enr.options?.B || q.options?.b || q.options?.B || ""),
                  c: cleanQuestionText(enr.options?.c || enr.options?.C || q.options?.c || q.options?.C || ""),
                  d: cleanQuestionText(enr.options?.d || enr.options?.D || q.options?.d || q.options?.D || "")
                },
                solution: cleanSolutionText(enr.solution || q.solution || ""),
                correctOption: (enr.correctOption || q.correctOption || cleanAns).toUpperCase(),
                tags: {
                  ...(q.tags || {}),
                  topic: masterTopic,
                  subtopic: masterSubtopic,
                  conceptTested: enr.conceptTested || q.conceptTested || ""
                }
              };
            });

            const qDir = path.join(process.cwd(), "src", "data", "mock_questions");
            if (!fs.existsSync(qDir)) fs.mkdirSync(qDir, { recursive: true });
            fs.writeFileSync(path.join(qDir, `${calculatedReport.id}.json`), JSON.stringify(enrichedMasterList, null, 2), "utf-8");
          } catch (qSaveErr) {
            console.error("[Mock Import] Error saving mock questions file:", qSaveErr);
          }
        } catch (repErr) {
          console.error("[Mock Import] Error saving score report:", repErr);
        }
      }

      // Reconcile and stamp mockIds across mock_errors
      syncMockErrorsWithActiveMocks();

      // Re-initialize Tommy's in-memory store so newly imported questions are immediately searchable
      try {
        const { globalStore } = await import('./api/chat');
        globalStore.initialize(process.cwd(), true);
        console.log('[Mock Import] Tommy AI store re-initialized with new questions.');
      } catch (e: any) {
        console.warn('[Mock Import] Could not reinitialize Tommy store:', e?.message || e);
      }

      invalidateSubjectDataCache();
      invalidateBundledMockQuestionsCache();
      console.log(`[Mock Import] Success:`, resultsSummary);
      res.json({ success: true, imported: resultsSummary, scoreReport: calculatedReport });
    } catch (err: any) {
      console.error("[Mock Import] Error:", err);
      res.status(500).json({ error: err.message || "Failed to process mock import" });
    }
  });

  // Mock Reports Endpoints
  app.get("/api/mock-reports", (req, res) => {
    try {
      const mockReportPath = path.join(process.cwd(), "src", "data", "mock_reports.json");
      if (!fs.existsSync(mockReportPath)) return res.json([]);
      const data = JSON.parse(fs.readFileSync(mockReportPath, "utf-8"));
      res.json(data);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/mock-reports", (req, res) => {
    try {
      const report = req.body;
      const mockReportPath = path.join(process.cwd(), "src", "data", "mock_reports.json");
      let reports: any[] = [];
      if (fs.existsSync(mockReportPath)) {
        try {
          reports = JSON.parse(fs.readFileSync(mockReportPath, "utf-8"));
        } catch {
          reports = [];
        }
      }
      reports.unshift(report);
      fs.writeFileSync(mockReportPath, JSON.stringify(reports, null, 2), "utf-8");
      res.json({ success: true, report });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Mock Questions Endpoints
  app.get("/api/mock-questions/:id", (req, res) => {
    try {
      const { id } = req.params;
      const qPath = path.join(process.cwd(), "src", "data", "mock_questions", `${id}.json`);
      if (fs.existsSync(qPath)) {
        const questions = JSON.parse(fs.readFileSync(qPath, "utf-8"));
        return res.json(questions);
      }
      res.json([]);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/mock-questions/:id", (req, res) => {
    try {
      const { id } = req.params;
      const rawQuestions = req.body;
      const questions = Array.isArray(rawQuestions)
        ? rawQuestions.map(cleanAndNormalizeQuestion)
        : rawQuestions;

      const qDir = path.join(process.cwd(), "src", "data", "mock_questions");
      if (!fs.existsSync(qDir)) fs.mkdirSync(qDir, { recursive: true });
      fs.writeFileSync(path.join(qDir, `${id}.json`), JSON.stringify(questions, null, 2), "utf-8");

      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Maintenance endpoint: Batch clean all existing mock files
  app.post("/api/clean-existing-mocks", (req, res) => {
    try {
      const dir = path.join(process.cwd(), "src", "data", "mock_questions");
      let filesProcessed = 0;
      let questionsProcessed = 0;

      if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir).filter(f => f.endsWith(".json"));
        for (const file of files) {
          const filePath = path.join(dir, file);
          try {
            const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
            if (Array.isArray(data)) {
              const cleaned = data.map(cleanAndNormalizeQuestion);
              fs.writeFileSync(filePath, JSON.stringify(cleaned, null, 2), "utf-8");
              questionsProcessed += cleaned.length;
              filesProcessed++;
            }
          } catch (err) {
            console.error(`Error cleaning mock file ${filePath}:`, err);
          }
        }
      }

      res.json({ success: true, filesProcessed, questionsProcessed });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  function normalizeMockTitle(title: string = ''): string {
    return String(title || '')
      .toLowerCase()
      .replace(/[–—]/g, '-')
      .replace(/['’`]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeQText(text: string = ''): string {
    return String(text || '')
      .toLowerCase()
      .replace(/\r\n/g, '\n')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Helper function to keep mock_errors and mock_questions 100% in sync with active mock_reports.json
  function syncMockErrorsWithActiveMocks() {
    const cwd = process.cwd();
    const reportsPath = path.join(cwd, "src", "data", "mock_reports.json");
    const qDir = path.join(cwd, "src", "data", "mock_questions");
    const mockErrorsDir = path.join(cwd, "src", "data", "mock_errors");

    if (!fs.existsSync(reportsPath)) return {};

    let reports: any[] = [];
    try {
      reports = JSON.parse(fs.readFileSync(reportsPath, "utf-8"));
    } catch {
      return {};
    }

    const activeReportIds = new Set<string>(reports.map((r: any) => r.id).filter(Boolean));

    // Remove any orphaned mock_questions files not present in active mock_reports.json
    if (fs.existsSync(qDir)) {
      fs.readdirSync(qDir).filter(f => f.endsWith(".json")).forEach(f => {
        const id = f.replace(".json", "");
        if (!activeReportIds.has(id)) {
          try { fs.unlinkSync(path.join(qDir, f)); } catch {}
        }
      });
    }

    const activeQuestionSignatures = new Map<string, string>(); // questionText -> mockId
    const activeTitles = new Map<string, string>(); // normalizedTitle -> mockId

    reports.forEach((r: any) => {
      if (r.title) activeTitles.set(normalizeMockTitle(r.title), r.id);
    });

    activeReportIds.forEach(id => {
      const p = path.join(qDir, `${id}.json`);
      if (fs.existsSync(p)) {
        try {
          const arr = JSON.parse(fs.readFileSync(p, "utf-8"));
          if (Array.isArray(arr)) {
            arr.forEach((q: any) => {
              if (q.testName) activeTitles.set(normalizeMockTitle(q.testName), id);
              if (q.testTitle) activeTitles.set(normalizeMockTitle(q.testTitle), id);
              const text = normalizeQText(q.question || q.questionText || "");
              if (text) activeQuestionSignatures.set(text, id);
            });
          }
        } catch {}
      }
    });

    const files = ["english.json", "mathematics.json", "reasoning.json", "general_awareness.json"];
    const summary: Record<string, { before: number; after: number; removed: number }> = {};

    files.forEach(file => {
      const filePath = path.join(mockErrorsDir, file);
      if (!fs.existsSync(filePath)) return;
      try {
        const chapters = JSON.parse(fs.readFileSync(filePath, "utf-8"));
        let before = 0;
        let after = 0;

        chapters.forEach((ch: any) => {
          if (!Array.isArray(ch.questions)) return;
          before += ch.questions.length;
          ch.questions = ch.questions.filter((q: any) => {
            const tName = normalizeMockTitle(q.testName || q.testTitle || "");
            const qText = normalizeQText(q.question || q.questionText || "");
            const mId = q.mockId || q.testId;

            // Determine if question matches an active mock
            let matchedMockId: string | undefined = undefined;
            if (mId && activeReportIds.has(mId)) {
              matchedMockId = mId;
            } else if (tName && activeTitles.has(tName)) {
              matchedMockId = activeTitles.get(tName);
            } else if (qText && activeQuestionSignatures.has(qText)) {
              matchedMockId = activeQuestionSignatures.get(qText);
            }

            if (matchedMockId) {
              // Stamp mockId and testId so future deletions by ID are immediate and robust
              q.mockId = matchedMockId;
              q.testId = matchedMockId;
              return true;
            }
            // Safety: preserve questions with no identifiers at all (manually added / legacy)
            if (!mId && !tName && !qText) return true;
            return false;
          });
          ch.questions.forEach((q: any, idx: number) => { q.q_num = idx + 1; });
          after += ch.questions.length;
        });

        fs.writeFileSync(filePath, JSON.stringify(chapters, null, 2), "utf-8");
        summary[file] = { before, after, removed: before - after };
      } catch {}
    });

    return summary;
  }

  function deleteMockAndCleanEverything(id: string) {
    const cwd = process.cwd();
    const mockReportPath = path.join(cwd, "src", "data", "mock_reports.json");
    const qDir = path.join(cwd, "src", "data", "mock_questions");
    const mockErrorsDir = path.join(cwd, "src", "data", "mock_errors");

    let reports: any[] = [];
    if (fs.existsSync(mockReportPath)) {
      try {
        reports = JSON.parse(fs.readFileSync(mockReportPath, "utf-8"));
      } catch {
        reports = [];
      }
    }

    const targetReport = reports.find((r: any) => r.id === id);
    const targetTitles = new Set<string>();
    if (targetReport && targetReport.title) {
      targetTitles.add(normalizeMockTitle(targetReport.title));
    }

    const targetQuestionSignatures = new Set<string>();
    const targetQuestionIds = new Set<string>();

    const p = path.join(qDir, `${id}.json`);
    if (fs.existsSync(p)) {
      try {
        const arr = JSON.parse(fs.readFileSync(p, "utf-8"));
        if (Array.isArray(arr)) {
          arr.forEach((q: any) => {
            if (q.id) targetQuestionIds.add(String(q.id));
            if (q.testName) targetTitles.add(normalizeMockTitle(q.testName));
            if (q.testTitle) targetTitles.add(normalizeMockTitle(q.testTitle));
            const text = normalizeQText(q.question || q.questionText || "");
            if (text) targetQuestionSignatures.add(text);
          });
        }
      } catch {}
      try { fs.unlinkSync(p); } catch {}
    }

    // Remove from mock_reports.json
    reports = reports.filter((r: any) => r.id !== id);
    fs.writeFileSync(mockReportPath, JSON.stringify(reports, null, 2), "utf-8");

    // Remove from mock_errors
    const files = ["english.json", "mathematics.json", "reasoning.json", "general_awareness.json"];
    files.forEach(file => {
      const filePath = path.join(mockErrorsDir, file);
      if (!fs.existsSync(filePath)) return;
      try {
        const chapters = JSON.parse(fs.readFileSync(filePath, "utf-8"));
        chapters.forEach((ch: any) => {
          if (!Array.isArray(ch.questions)) return;
          ch.questions = ch.questions.filter((q: any) => {
            if (q.mockId === id || q.testId === id) return false;
            if (q.id && targetQuestionIds.has(String(q.id))) return false;
            const text = normalizeQText(q.question || q.questionText || "");
            if (text && targetQuestionSignatures.has(text)) return false;
            const tName = normalizeMockTitle(q.testName || q.testTitle || "");
            if (tName && targetTitles.has(tName)) return false;
            return true;
          });
          ch.questions.forEach((q: any, idx: number) => { q.q_num = idx + 1; });
        });
        fs.writeFileSync(filePath, JSON.stringify(chapters, null, 2), "utf-8");
      } catch {}
    });

    // Run global sync to clean any remaining orphans and stamp mockIds
    return syncMockErrorsWithActiveMocks();
  }

  // Explicit sync endpoint for manual reconciliation
  app.post("/api/mock-errors/sync", (req, res) => {
    try {
      const summary = syncMockErrorsWithActiveMocks();
      res.json({ success: true, summary });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/mock-reports/:id", (req, res) => {
    try {
      const { id } = req.params;
      const syncSummary = deleteMockAndCleanEverything(id);
      res.json({ success: true, syncSummary });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Remove all sectional mocks except Testbook
  app.delete("/api/mock-reports/sectional/non-testbook", (req, res) => {
    try {
      const mockReportPath = path.join(process.cwd(), "src", "data", "mock_reports.json");
      if (!fs.existsSync(mockReportPath)) return res.json({ success: true, count: 0 });

      let reports = JSON.parse(fs.readFileSync(mockReportPath, "utf-8"));
      const toRemove: any[] = [];
      const toKeep: any[] = [];

      reports.forEach((r: any) => {
        if (r.type === "sectional") {
          let platform = r.platform;
          if (!platform) {
            const qPath = path.join(process.cwd(), "src", "data", "mock_questions", `${r.id}.json`);
            if (fs.existsSync(qPath)) {
              try {
                const qs = JSON.parse(fs.readFileSync(qPath, "utf-8"));
                if (Array.isArray(qs) && qs[0]) platform = qs[0].platform;
              } catch {}
            }
          }
          if (platform && platform.toLowerCase() === "testbook") {
            toKeep.push(r);
          } else {
            toRemove.push(r);
          }
        } else {
          toKeep.push(r);
        }
      });

      toRemove.forEach(r => {
        deleteMockAndCleanEverything(r.id);
      });

      res.json({ success: true, removedCount: toRemove.length });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/mock-reports", (req, res) => {
    try {
      const cwd = process.cwd();
      const mockReportPath = path.join(cwd, "src", "data", "mock_reports.json");
      fs.writeFileSync(mockReportPath, "[]", "utf-8");

      const qDir = path.join(cwd, "src", "data", "mock_questions");
      if (fs.existsSync(qDir)) {
        fs.readdirSync(qDir).filter(f => f.endsWith(".json")).forEach(f => {
          try { fs.unlinkSync(path.join(qDir, f)); } catch {}
        });
      }

      const mockErrorsDir = path.join(cwd, "src", "data", "mock_errors");
      const files = ["english.json", "mathematics.json", "reasoning.json", "general_awareness.json"];
      files.forEach(file => {
        const filePath = path.join(mockErrorsDir, file);
        if (fs.existsSync(filePath)) {
          try {
            const chapters = JSON.parse(fs.readFileSync(filePath, "utf-8"));
            chapters.forEach((ch: any) => { ch.questions = []; });
            fs.writeFileSync(filePath, JSON.stringify(chapters, null, 2), "utf-8");
          } catch {}
        }
      });

      invalidateSubjectDataCache();
      invalidateBundledMockQuestionsCache();
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Vite middleware for development
  const httpServer = createHttpServer(app);
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        port: PORT,
        ...(process.env.DISABLE_HMR === "true"
          ? { ws: false as const, hmr: false as const }
          : { hmr: { server: httpServer } }),
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
