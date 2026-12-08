import fs from 'node:fs'
import path from 'node:path'

const SOURCE_DIR = process.argv[2] || 'D:\\My-Project\\tethon\\telegram_file_sync\\downloads\\html'
const OUT_DIR = path.resolve('public/guidely')

const ENTITY_MAP = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&sup2;': '²',
  '&sup3;': '³',
  '&sup1;': '¹',
  '&times;': '×',
  '&divide;': '÷',
  '&minus;': '−',
  '&ndash;': '–',
  '&mdash;': '—',
  '&plusmn;': '±',
  '&deg;': '°',
  '&radic;': '√',
  '&pi;': 'π',
  '&le;': '≤',
  '&ge;': '≥',
  '&ne;': '≠',
  '&approx;': '≈',
  '&infin;': '∞',
  '&rarr;': '→',
  '&larr;': '←',
  '&harr;': '↔',
  '&lsquo;': '‘',
  '&rsquo;': '’',
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&hellip;': '…',
  '&frac12;': '½',
  '&frac14;': '¼',
  '&frac34;': '¾'
}

function decodeEntities(str) {
  if (!str) return ''
  return str
    .replace(/&[a-zA-Z0-9#]+;/g, m => {
      if (ENTITY_MAP[m]) return ENTITY_MAP[m]
      if (m.startsWith('&#x')) {
        const code = parseInt(m.slice(3, -1), 16)
        return Number.isFinite(code) ? String.fromCodePoint(code) : m
      }
      if (m.startsWith('&#')) {
        const code = parseInt(m.slice(2, -1), 10)
        return Number.isFinite(code) ? String.fromCodePoint(code) : m
      }
      return m
    })
}

function stripHindiBlocks(html) {
  if (!html) return ''
  // Guidely wraps Hindi translations in dashed-border divs
  return html
    .replace(/<div[^>]*border-top:\s*1px\s+dashed[^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/<div[^>]*color:\s*#888[^>]*>[\s\S]*?<\/div>/gi, '')
}

function extractImages(html) {
  const images = []
  const cleaned = (html || '').replace(/<img\b[^>]*>/gi, tag => {
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i)
    const altMatch = tag.match(/\balt=["']([^"']*)["']/i)
    if (srcMatch && srcMatch[1]) {
      images.push({ src: srcMatch[1], alt: altMatch?.[1] || '' })
    }
    return ''
  })
  return { cleaned, images }
}

function htmlTableToMarkdown(tableHtml) {
  const rows = []
  const trMatches = tableHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []
  for (const tr of trMatches) {
    const cells = []
    const cellMatches = tr.match(/<(?:th|td)\b[^>]*>[\s\S]*?<\/(?:th|td)>/gi) || []
    for (const c of cellMatches) {
      const inner = c
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
      cells.push(decodeEntities(inner).replace(/\s+/g, ' ').trim())
    }
    if (cells.length) rows.push(cells)
  }
  if (!rows.length) return ''
  const colCount = Math.max(...rows.map(r => r.length))
  const pad = r => Array.from({ length: colCount }, (_, i) => (r[i] ?? '').replace(/\|/g, '/'))
  const header = `| ${pad(rows[0]).join(' | ')} |`
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`
  const body = rows.slice(1).map(r => `| ${pad(r).join(' | ')} |`)
  return `\n\n${[header, sep, ...body].join('\n')}\n\n`
}

function htmlToText(rawHtml, { keepImages = true } = {}) {
  const noHindi = stripHindiBlocks(rawHtml)
  const { cleaned: noImgs, images } = extractImages(noHindi)

  let text = noImgs
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, m => htmlTableToMarkdown(m))
    .replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi, (_, inner) => `^(${inner.replace(/<[^>]+>/g, '').trim()})`)
    .replace(/<sub\b[^>]*>([\s\S]*?)<\/sub>/gi, (_, inner) => `_${inner.replace(/<[^>]+>/g, '').trim()}`)
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')

  text = decodeEntities(text)
    .replace(/\*\*(\s*)\*\*/g, '$1')
    .split('\n')
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    // Drop any residual Devanagari-heavy lines
    .filter(l => !(/[\u0900-\u097F]/.test(l) && !/[A-Za-z0-9]/.test(l.replace(/[\u0900-\u097F]/g, ''))))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return keepImages ? { text, images } : { text, images: [] }
}

function classifyFile(fileName, title) {
  const s = `${fileName} ${title}`.toLowerCase()

  // 1. Reasoning
  const reasoningRules = [
    [/input[-\s]?output|machine input/, 'Input-Output'],
    [/coding[-\s]?decoding|coding decoding/, 'Coding-Decoding'],
    [/syllogism/, 'Syllogism'],
    [/inequalit|coded inequality/, 'Inequalities'],
    [/blood relation(?!.*(?:puzzle|seating|arrangement|circular|linear|floor|square|rectangular|triangle|pentagon|hexagon))/, 'Blood Relations'],
    [/direction|distance/, 'Direction Sense'],
    [/alphanumeric|alphabet.*series|number.*series|symbol.*series|word.*series|letter.*series|series with fillup/, 'Alphanumeric & Letter Series'],
    [/data sufficiency/, null], // could be Quant or Reasoning; check below
    [/statement.*assumption|assumption|conclusion|inference|course of action|cause and effect|critical reasoning|decision making|data sufficiency.*reason/, 'Critical Reasoning'],
    // Seating Arrangement Subgroups (SBI & IBPS PO)
    [/circular|concentric circular|circumference/, 'Seating — Circular & Concentric'],
    [/linear|parallel row|row based|single row|double row|uncertain.*(?:row|linear|person)|row.*seating/, 'Seating — Linear & Parallel Row'],
    [/square|rectangular|triangle|triangular|pentagon|hexagonal|octagonal|polygon/, 'Seating — Square, Rectangular & Polygon'],
    [/seating arrangement|arrangement 123.*seating/, 'Seating — Other & Diagram'],
    // Puzzle Subgroups (SBI & IBPS PO)
    [/floor|flat/, 'Puzzles — Floor & Flat'],
    [/box|stack|shelf|rack/, 'Puzzles — Box & Stack'],
    [/month|date|day|week|calendar/, 'Puzzles — Month, Date & Day'],
    [/year|age puzzle|born/, 'Puzzles — Year & Age'],
    [/designation|post based|hierarchy|department/, 'Puzzles — Designation & Department'],
    [/comparison|distribution|grouping|city|tabular|table based|matrix|grid|categor|variable|uncertain/, 'Puzzles — Comparison, Distribution & Grid'],
    [/puzzle/, 'Puzzles — Coded & Miscellaneous'],
    [/order and ranking|ranking/, 'Order & Ranking'],
    [/word formation|pair formation|meaningful word|odd one out|alphabet test|dictionary|number pair/, 'Miscellaneous Reasoning']
  ]

  // 2. English
  const englishRules = [
    [/reading comprehension|rc\b|passage/, 'Reading Comprehension'],
    [/cloze test|cloze/, 'Cloze Test'],
    [/error spotting|error detection|spot the error|sentence error|incorrect sentence|correct sentence/, 'Error Spotting'],
    [/para\s*jumble|parajumble|sentence rearrangement|rearrangement|jumbled/, 'Para Jumbles & Rearrangement'],
    [/fill in the blank|fillers|double filler|single filler|triple filler|word filler/, 'Fillers'],
    [/phrase replacement|sentence improvement|sentence correction/, 'Sentence Improvement'],
    [/synonym|antonym|vocab|word usage|word swap|word replacement|idiom|phrase|spelling|misspelt|contextual meaning|homonym/, 'Vocabulary & Word Usage'],
    [/connectors|starters|sentence completion|column|match the column|coherent paragraph/, 'Sentence Connectors & Completion']
  ]

  // 3. Quant
  const quantRules = [
    [/simplification/, 'Simplification'],
    [/approximation/, 'Approximation'],
    [/number series|missing number|wrong number/, 'Number Series'],
    [/quadratic|quantity\s*1|quantity\s*i|comparison of quantities/, 'Quadratic & Quantity Comparison'],
    [/\bdi\b|data interpretation|caselet|bar graph|pie chart|line graph|tabular|table di|radar|funnel|missing di|mixed di|application based di|arithmetic based caselet|application_based_di/, 'Data Interpretation & Caselets'],
    [/percentage/, 'Percentage'],
    [/profit.*loss|discount/, 'Profit, Loss & Discount'],
    [/simple interest|compound interest|\bsi\b.*\bci\b/, 'Simple & Compound Interest'],
    [/ratio|proportion|partnership/, 'Ratio & Partnership'],
    [/average/, 'Averages'],
    [/\bages?\b/, 'Problems on Ages'],
    [/mixture|allegation|alligation/, 'Mixture & Alligation'],
    [/time and work|pipes|cistern/, 'Time, Work & Pipes'],
    [/time.*speed|speed.*distance|boat|stream|train/, 'Time, Speed, Boats & Trains'],
    [/mensuration|area|volume|perimeter/, 'Mensuration'],
    [/permutation|combination|probability/, 'Permutation, Combination & Probability'],
    [/application sum|arithmetic|number system|lcm|hcf|surds|indices/, 'Arithmetic & Application Sums']
  ]

  // Check English first (very distinct keywords)
  for (const [re, topic] of englishRules) {
    if (re.test(s)) return { subject: 'English', topic }
  }

  // Disambiguate Data Sufficiency
  if (/data sufficiency/.test(s)) {
    if (/puzzle|seating|blood|direction|coding|ranking|reasoning/.test(s)) {
      return { subject: 'Reasoning', topic: 'Data Sufficiency (Reasoning)' }
    }
    return { subject: 'Quant', topic: 'Data Sufficiency (Quant)' }
  }

  // Check Reasoning
  for (const [re, topic] of reasoningRules) {
    if (topic && re.test(s)) return { subject: 'Reasoning', topic }
  }

  // Check Quant
  for (const [re, topic] of quantRules) {
    if (re.test(s)) return { subject: 'Quant', topic }
  }

  // Fallback heuristics
  if (/reasoning|mains.*seat|prelims.*seat/.test(s)) {
    return { subject: 'Reasoning', topic: 'Miscellaneous Reasoning' }
  }
  if (/english|grammar/.test(s)) {
    return { subject: 'English', topic: 'English Miscellaneous' }
  }
  return { subject: 'Quant', topic: 'Quant Miscellaneous' }
}

function main() {
  if (!fs.existsSync(SOURCE_DIR)) {
    console.error('Source directory not found:', SOURCE_DIR)
    process.exit(1)
  }

  const files = fs.readdirSync(SOURCE_DIR).filter(f => f.toLowerCase().endsWith('.html')).sort()
  const bySubject = { Quant: [], Reasoning: [], English: [] }
  let parsedFiles = 0
  let failedFiles = 0
  let totalQuestions = 0

  for (const file of files) {
    const fullPath = path.join(SOURCE_DIR, file)
    const html = fs.readFileSync(fullPath, 'utf8')
    const match = html.match(/const questions = (\[[\s\S]*?\]);/)
    if (!match) {
      failedFiles++
      continue
    }

    let rawQuestions
    try {
      rawQuestions = JSON.parse(match[1])
    } catch {
      failedFiles++
      continue
    }

    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i)
    const pageTitle = decodeEntities(titleMatch?.[1] || '').replace(/\|.*$/, '').trim()
    const setName = file.replace(/\.html$/i, '').trim()
    const level = /\bmains\b/i.test(`${file} ${pageTitle}`) ? 'Mains' : /\bprelims\b/i.test(`${file} ${pageTitle}`) ? 'Prelims' : 'Practice'
    const { subject, topic } = classifyFile(file, pageTitle)

    const questions = []
    for (const rq of rawQuestions) {
      const qParsed = htmlToText(rq.question || '')
      const solParsed = htmlToText(rq.solution_text || '')
      const options = [rq.option_1, rq.option_2, rq.option_3, rq.option_4, rq.option_5]
        .map(o => htmlToText(o || '', { keepImages: false }).text)
        .filter(Boolean)

      const ansIdx = Number.parseInt(String(rq.answer ?? ''), 10)
      if (!qParsed.text || options.length < 2 || !Number.isFinite(ansIdx) || ansIdx < 0 || ansIdx >= options.length) {
        continue
      }

      questions.push({
        id: String(rq.id || ''),
        section: subject,
        topic,
        subtopic: setName,
        passage: '',
        text: qParsed.text,
        options,
        answer: ansIdx,
        avg: '--',
        solution: solParsed.text,
        images: qParsed.images,
        solutionImages: solParsed.images
      })
    }

    if (!questions.length) {
      failedFiles++
      continue
    }

    parsedFiles++
    totalQuestions += questions.length

    bySubject[subject].push({
      id: setName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      title: setName,
      level,
      topic,
      questions
    })
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })

  const manifest = {
    generatedAt: new Date().toISOString(),
    totalFiles: files.length,
    parsedFiles,
    failedFiles,
    totalQuestions,
    subjects: {}
  }

  for (const subject of ['Quant', 'Reasoning', 'English']) {
    const sets = bySubject[subject]
    const topicMap = new Map()
    let qCount = 0
    for (const s of sets) {
      qCount += s.questions.length
      if (!topicMap.has(s.topic)) topicMap.set(s.topic, { topic: s.topic, sets: 0, questions: 0 })
      const entry = topicMap.get(s.topic)
      entry.sets += 1
      entry.questions += s.questions.length
    }
    const fileName = `${subject.toLowerCase()}.json`
    fs.writeFileSync(path.join(OUT_DIR, fileName), JSON.stringify({ subject, sets }))
    manifest.subjects[subject] = {
      file: fileName,
      sets: sets.length,
      questions: qCount,
      topics: [...topicMap.values()].sort((a, b) => a.topic.localeCompare(b.topic))
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log('Guidely import complete:', JSON.stringify({
    totalFiles: manifest.totalFiles,
    parsedFiles: manifest.parsedFiles,
    failedFiles: manifest.failedFiles,
    totalQuestions: manifest.totalQuestions,
    Quant: { sets: manifest.subjects.Quant.sets, questions: manifest.subjects.Quant.questions },
    Reasoning: { sets: manifest.subjects.Reasoning.sets, questions: manifest.subjects.Reasoning.questions },
    English: { sets: manifest.subjects.English.sets, questions: manifest.subjects.English.questions }
  }, null, 2))
}

main()
