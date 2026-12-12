import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Landmark,
  Bookmark,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Languages,
  FileText,
  BarChart3,
  Clock,
  CheckCircle2,
  AlertTriangle,
  X,
  BookOpen,
  Search,
  Trash2
} from 'lucide-react'
import original from '../data/bank-sbi-2026.json'
import catalog from '../data/bank-syllabus.json'
import { readLocalBucket, patchLocalBucketKey } from '../utils/localStore'
import './bank.css'

type Paper = typeof original
type QuestionItem = Paper['questions'][number] & {
  textHi?: string
  passageHi?: string
  optionsHi?: string[]
  solutionHi?: string
  solutionImages?: { src: string; alt?: string }[]
  sourcePaperId?: string
  sourcePaperTitle?: string
}
type Questions = QuestionItem[]

interface AttemptState {
  i: number
  done: boolean
  answers: number[]
  time: number[]
  saved: boolean[]
  marked: boolean[]
  visited?: boolean[]
}

type SourceRef =
  | { kind: 'exams'; exams: ExamKey[]; runId: string }
  | { kind: 'guidely'; subject: string; level: string; runId: string }

interface BankAttemptRecord {
  id: string
  title: string
  section: string
  timed: boolean
  completedAt: string
  totalQuestions: number
  correct: number
  incorrect: number
  unattempted: number
  score: number
  totalTime: number
  state: AttemptState
  sourceRef?: SourceRef
  qs?: Questions
}

const shiftPapers = [
  original,
  ...Object.values(
    import.meta.glob<Paper>('../data/bank-papers/*.json', { eager: true, import: 'default' })
  )
]

const SECTION_ORDER = ['English', 'Quant', 'Reasoning']

const sbiShiftPapers = shiftPapers.filter(p => p.id.toLowerCase().startsWith('sbi'))

const buildCombinedPaper = (id: string, label: string, list: Paper[]): Paper => ({
  id,
  title: `${label} · Combined (${list.reduce((sum, p) => sum + p.questions.length, 0)} Qs)`,
  questions: SECTION_ORDER.flatMap(sec =>
    list.flatMap(p =>
      p.questions
        .filter(q => q.section === sec)
        .map(q => ({
          ...q,
          sourcePaperId: p.id,
          sourcePaperTitle: p.title
        }))
    )
  ) as Paper['questions']
})

const ibpsShiftPapers = shiftPapers.filter(p => p.id.toLowerCase().startsWith('ibps'))

type ExamKey = 'SBI' | 'IBPS'
const examGroups: { key: ExamKey; label: string; papers: Paper[] }[] = [
  { key: 'SBI', label: 'SBI', papers: sbiShiftPapers },
  { key: 'IBPS', label: 'IBPS', papers: ibpsShiftPapers }
]

const fresh = (qs: Questions): AttemptState => ({
  i: 0,
  done: false,
  answers: qs.map(() => -1),
  time: qs.map(() => 0),
  saved: qs.map(() => false),
  marked: qs.map(() => false),
  visited: qs.map((_, idx) => idx === 0)
})

const clock = (n: number) =>
  [Math.floor(n / 60), n % 60].map(x => String(x).padStart(2, '0')).join(':')

const allowedSeconds = (items: Questions) =>
  items.reduce((sum, item) => sum + (item.section === 'English' ? 30 : 40), 0)

export default function BankCorner({ owner }: { owner: string }) {
  const [open, set] = useState(false)
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-2 rounded-xl bg-cyan-700 hover:bg-cyan-800 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors cursor-pointer"
        onClick={() => set(true)}
      >
        <Landmark size={17} />
        <span>Bank Corner</span>
      </button>
      {open && createPortal(<Library owner={owner} close={() => set(false)} />, document.body)}
    </>
  )
}

const labelsBySection = {
  Quant: 'Quantitative Aptitude & Data Analysis / Interpretation',
  Reasoning: 'Reasoning Ability & Computer Aptitude',
  English: 'English Language'
}

interface GuidelySet {
  id: string
  title: string
  level: string
  topic: string
  questions: Questions
}

interface GuidelySubjectData {
  subject: string
  sets: GuidelySet[]
}

interface GuidelyManifest {
  totalFiles: number
  parsedFiles: number
  totalQuestions: number
  subjects: Record<
    string,
    {
      file: string
      sets: number
      questions: number
      topics: { topic: string; sets: number; questions: number }[]
    }
  >
}

function Library({ owner, close }: { owner: string; close: () => void }) {
  const historyStorageKey = 'bank:history:' + owner
  const [sourceMode, setSourceMode] = useState<'exams' | 'guidely' | 'analytics'>('exams')
  const [selectedExams, setSelectedExams] = useState<ExamKey[]>(['SBI'])
  const [timedMode, setTimedMode] = useState(false)
  const [section, select] = useState<keyof typeof labelsBySection>('Quant')
  const [topic, expand] = useState('')
  const [guidelyLevel, setGuidelyLevel] = useState<'All' | 'Prelims' | 'Mains' | 'Practice'>('All')
  const [guidelySearch, setGuidelySearch] = useState('')
  const [guidelyManifest, setGuidelyManifest] = useState<GuidelyManifest | null>(null)
  const [guidelyCache, setGuidelyCache] = useState<Record<string, GuidelySubjectData>>({})
  const [guidelyLoading, setGuidelyLoading] = useState(false)
  const [history, setHistory] = useState<BankAttemptRecord[]>(() => {
    try {
      const raw = localStorage.getItem(historyStorageKey)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [run, start] = useState<{
    rows: Questions
    id: string
    title?: string
    reviewAttempt?: BankAttemptRecord
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    readLocalBucket<Record<string, unknown>>('bank').then(disk => {
      if (cancelled || !disk) return
      const diskHistory = disk[historyStorageKey]
      if (Array.isArray(diskHistory) && diskHistory.length && !localStorage.getItem(historyStorageKey)) {
        setHistory(diskHistory as BankAttemptRecord[])
        try {
          localStorage.setItem(historyStorageKey, JSON.stringify(diskHistory))
        } catch {}
      }
    })
    return () => {
      cancelled = true
    }
  }, [historyStorageKey])

  function saveAttemptToHistory(record: BankAttemptRecord) {
    setHistory(prev => {
      const next = [record, ...prev.filter(r => r.id !== record.id)].slice(0, 100)
      try {
        localStorage.setItem(historyStorageKey, JSON.stringify(next))
      } catch {}
      void patchLocalBucketKey('bank', historyStorageKey, next)
      return next
    })
  }

  function deleteAttemptFromHistory(id: string) {
    setHistory(prev => {
      const next = prev.filter(r => r.id !== id)
      try {
        localStorage.setItem(historyStorageKey, JSON.stringify(next))
      } catch {}
      void patchLocalBucketKey('bank', historyStorageKey, next)
      return next
    })
  }

  useEffect(() => {
    if (guidelyManifest) return
    fetch('/guidely/manifest.json')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data) setGuidelyManifest(data)
      })
      .catch(() => {})
  }, [guidelyManifest])

  useEffect(() => {
    if (sourceMode !== 'guidely') return
    if (guidelyCache[section]) return
    setGuidelyLoading(true)
    fetch(`/guidely/${section.toLowerCase()}.json`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: GuidelySubjectData | null) => {
        if (data) {
          setGuidelyCache(prev => ({ ...prev, [section]: data }))
        }
      })
      .catch(() => {})
      .finally(() => setGuidelyLoading(false))
  }, [sourceMode, section, guidelyCache])

  const activeKeys = examGroups.map(g => g.key).filter(k => selectedExams.includes(k))
  const combinedId =
    activeKeys.length === 1 && activeKeys[0] === 'SBI'
      ? 'sbi-po-all-combined'
      : activeKeys.length === 1 && activeKeys[0] === 'IBPS'
      ? 'ibps-all-combined'
      : activeKeys.map(k => k.toLowerCase()).join('-') + '-all-combined'
  const combinedLabel = activeKeys.join(' + ')
  const activeList = examGroups.filter(g => activeKeys.includes(g.key)).flatMap(g => g.papers)
  const paper = buildCombinedPaper(combinedId, combinedLabel, activeList)
  const all = paper.questions as Questions
  const rows = all.filter(q => q.section === section)

  function toggleExam(key: ExamKey) {
    setSelectedExams(prev => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter(k => k !== key) : prev
      }
      return [...prev, key]
    })
    expand('')
  }

  if (run) {
    const activePaper = run.title
      ? { ...paper, id: 'guidely-' + section.toLowerCase(), title: run.title }
      : paper
    const currentSourceRef: SourceRef | undefined = run.reviewAttempt
      ? run.reviewAttempt.sourceRef
      : sourceMode === 'guidely'
      ? { kind: 'guidely', subject: section, level: guidelyLevel, runId: run.id }
      : { kind: 'exams', exams: activeKeys, runId: run.id }
    return (
      <Mock
        paper={activePaper}
        qs={run.rows}
        timed={run.reviewAttempt ? run.reviewAttempt.timed : timedMode}
        sourceRef={currentSourceRef}
        reviewAttempt={run.reviewAttempt}
        onRecordAttempt={saveAttemptToHistory}
        storage={
          'bank:' +
          owner +
          ':' +
          (sourceMode === 'guidely' ? `guidely:${section}:${guidelyLevel}` : paper.id) +
          run.id +
          (timedMode ? ':timed' : '')
        }
        close={() => start(null)}
      />
    )
  }

  async function openReviewAttempt(rec: BankAttemptRecord) {
    if (rec.qs && rec.qs.length > 0) {
      start({ rows: rec.qs, id: '/review/' + rec.id, title: rec.title, reviewAttempt: rec })
      return
    }
    const ref = rec.sourceRef
    if (ref?.kind === 'exams') {
      const list = examGroups.filter(g => ref.exams.includes(g.key)).flatMap(g => g.papers)
      const built = buildCombinedPaper('review', rec.title, list).questions as Questions
      const parts = ref.runId.split('/').filter(Boolean)
      let rows = built
      if (parts[0]) rows = rows.filter(q => q.section === parts[0])
      if (parts[1]) rows = rows.filter(q => q.topic === parts[1])
      if (parts[2]) rows = rows.filter(q => q.subtopic === parts[2])
      if (rows.length > 0) {
        start({ rows, id: '/review/' + rec.id, title: rec.title, reviewAttempt: rec })
      }
      return
    }
    if (ref?.kind === 'guidely') {
      let subjectData = guidelyCache[ref.subject]
      if (!subjectData) {
        try {
          const r = await fetch(`/guidely/${ref.subject.toLowerCase()}.json`)
          if (r.ok) {
            subjectData = (await r.json()) as GuidelySubjectData
            setGuidelyCache(prev => ({ ...prev, [ref.subject]: subjectData! }))
          }
        } catch {}
      }
      if (!subjectData) return
      let rows: Questions = []
      if (ref.runId.startsWith('/set/')) {
        const setId = ref.runId.slice(5)
        rows = subjectData.sets.find(s => s.id === setId)?.questions || []
      } else if (ref.runId.startsWith('/topic/')) {
        const topicName = ref.runId.slice(7)
        rows = subjectData.sets
          .filter(s => s.topic === topicName && (ref.level === 'All' || s.level === ref.level))
          .flatMap(s => s.questions)
      }
      if (rows.length > 0) {
        start({ rows, id: '/review/' + rec.id, title: rec.title, reviewAttempt: rec })
      }
    }
  }

  function practice(items: Questions, id: string, title?: string) {
    return (
      <button
        type="button"
        disabled={!items.length}
        onClick={() => start({ rows: items, id, title })}
        className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-50 hover:bg-cyan-600 text-cyan-800 hover:text-white border border-cyan-200 hover:border-cyan-600 px-3 py-1.5 text-xs font-bold whitespace-nowrap transition-colors disabled:opacity-40 disabled:pointer-events-none"
      >
        <span>Practise</span>
        <span className="font-mono text-[11px] opacity-85">{items.length}</span>
      </button>
    )
  }

  const activeGuidelySubject = guidelyCache[section]
  const guidelyLevelCounts = (() => {
    const counts = { All: 0, Prelims: 0, Mains: 0, Practice: 0 }
    if (!activeGuidelySubject) return counts
    counts.All = activeGuidelySubject.sets.length
    for (const s of activeGuidelySubject.sets) {
      if (s.level === 'Prelims') counts.Prelims++
      else if (s.level === 'Mains') counts.Mains++
      else counts.Practice++
    }
    return counts
  })()

  const guidelyTopics = (() => {
    if (!activeGuidelySubject) return []
    const q = guidelySearch.trim().toLowerCase()
    const map = new Map<string, { topic: string; sets: GuidelySet[]; totalQs: number }>()
    for (const s of activeGuidelySubject.sets) {
      if (guidelyLevel !== 'All' && s.level !== guidelyLevel) continue
      if (q && !s.topic.toLowerCase().includes(q) && !s.title.toLowerCase().includes(q)) continue
      if (!map.has(s.topic)) map.set(s.topic, { topic: s.topic, sets: [], totalQs: 0 })
      const entry = map.get(s.topic)!
      entry.sets.push(s)
      entry.totalQs += s.questions.length
    }
    return [...map.values()].sort((a, b) => a.topic.localeCompare(b.topic))
  })()

  return (
    <div className="bank">
      <div className="bh">
        <div className="bh-left">
          <button className="bh-back" onClick={close} aria-label="Back to Study Hub">
            ←
          </button>
          <div className="bh-title">
            <div className="bh-title-row">
              <strong>Bank Corner</strong>
              <span className="bh-track-badge">Banking Track</span>
            </div>
            <small>{paper.title}</small>
          </div>
        </div>
      </div>

      <div className="bank-library-scroll">
        <div className="bank-library-inner space-y-5">
          {/* Source Switcher Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <button
              type="button"
              onClick={() => {
                setSourceMode('exams')
                expand('')
              }}
              className={`flex items-center justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                sourceMode === 'exams'
                  ? 'bg-white border-cyan-600 ring-2 ring-cyan-600/15 shadow-sm'
                  : 'bg-white/80 border-slate-200 hover:border-slate-300 hover:bg-white shadow-2xs'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    sourceMode === 'exams'
                      ? 'bg-cyan-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <Landmark size={20} />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-900">SBI &amp; IBPS Prelims</div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    Combined PO Prelims pool
                  </div>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                  sourceMode === 'exams'
                    ? 'bg-cyan-50 text-cyan-800 border border-cyan-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {all.length} Qs
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSourceMode('guidely')
                expand('')
              }}
              className={`flex items-center justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                sourceMode === 'guidely'
                  ? 'bg-white border-cyan-600 ring-2 ring-cyan-600/15 shadow-sm'
                  : 'bg-white/80 border-slate-200 hover:border-slate-300 hover:bg-white shadow-2xs'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    sourceMode === 'guidely'
                      ? 'bg-cyan-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <BookOpen size={20} />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-900">Guidely</div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    Subject &amp; topic-wise sets
                  </div>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                  sourceMode === 'guidely'
                    ? 'bg-cyan-50 text-cyan-800 border border-cyan-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {guidelyManifest ? `${guidelyManifest.parsedFiles} sets` : 'Load'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSourceMode('analytics')
                expand('')
              }}
              className={`flex items-center justify-between gap-3 p-4 rounded-2xl border text-left transition-all ${
                sourceMode === 'analytics'
                  ? 'bg-white border-cyan-600 ring-2 ring-cyan-600/15 shadow-sm'
                  : 'bg-white/80 border-slate-200 hover:border-slate-300 hover:bg-white shadow-2xs'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    sourceMode === 'analytics'
                      ? 'bg-cyan-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <BarChart3 size={20} />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-900">Analytics</div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    Review past attempts &amp; scores
                  </div>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                  sourceMode === 'analytics'
                    ? 'bg-cyan-50 text-cyan-800 border border-cyan-200'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {history.length}
              </span>
            </button>
          </div>

          {sourceMode !== 'analytics' && (
          <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            {sourceMode === 'exams' ? (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Banking Exams (multi-select)">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                  Exams
                </span>
                {examGroups.map(group => {
                  const isSelected = selectedExams.includes(group.key)
                  const qCount = group.papers.reduce((sum, p) => sum + p.questions.length, 0)
                  return (
                    <button
                      key={group.key}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => toggleExam(group.key)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                        isSelected
                          ? 'bg-cyan-700 text-white border-cyan-700 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isSelected && <CheckCircle2 size={13} />}
                      <span>{group.label}</span>
                      <span className="opacity-75 font-mono text-[11px]">({qCount})</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Guidely Subjects">
                {(['Quant', 'Reasoning', 'English'] as const).map(subj => {
                  const meta = guidelyManifest?.subjects?.[subj]
                  const active = section === subj
                  return (
                    <button
                      key={subj}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        select(subj)
                        expand('')
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                        active
                          ? 'bg-cyan-700 text-white border-cyan-700 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>{subj}</span>
                      {meta && (
                        <span className="opacity-75 font-mono text-[11px]">({meta.questions})</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 ml-auto">
              <div
                className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold"
                role="group"
                aria-label="Practice timing mode"
                title="Timed Practice: English 30s/Q, Quant & Reasoning 40s/Q"
              >
                <button
                  type="button"
                  aria-pressed={!timedMode}
                  onClick={() => setTimedMode(false)}
                  className={`px-3 py-1 rounded-lg transition-all ${
                    !timedMode
                      ? 'bg-white text-slate-900 font-bold shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Normal
                </button>
                <button
                  type="button"
                  aria-pressed={timedMode}
                  onClick={() => setTimedMode(true)}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg transition-all ${
                    timedMode
                      ? 'bg-amber-500 text-slate-950 font-bold shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Clock size={12} />
                  <span>Timed Practice</span>
                </button>
              </div>

              {sourceMode === 'exams' && (
                <button
                  type="button"
                  onClick={() => start({ rows: all, id: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-xs font-bold shadow-xs transition-colors"
                >
                  <Play size={12} />
                  <span>Full Paper · {all.length} Qs</span>
                </button>
              )}
            </div>
          </div>
          )}

          {sourceMode === 'analytics' ? (
            <div className="space-y-4">
              {(() => {
                const totalAttempts = history.length
                const totalAttemptedQs = history.reduce((s, r) => s + r.correct + r.incorrect, 0)
                const totalCorrect = history.reduce((s, r) => s + r.correct, 0)
                const totalTimeAll = history.reduce((s, r) => s + r.totalTime, 0)
                const overallAcc = totalAttemptedQs > 0 ? Math.round((totalCorrect / totalAttemptedQs) * 100) : 0
                const avgSecPerQ = totalAttemptedQs > 0 ? Math.round(totalTimeAll / totalAttemptedQs) : 0
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Attempts</div>
                      <div className="text-2xl font-extrabold text-slate-900 mt-1">{totalAttempts}</div>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Questions Solved</div>
                      <div className="text-2xl font-extrabold text-cyan-700 mt-1">{totalAttemptedQs}</div>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Accuracy</div>
                      <div className="text-2xl font-extrabold text-emerald-600 mt-1">{overallAcc}%</div>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Avg Time / Q</div>
                      <div className="text-2xl font-extrabold text-amber-600 mt-1">{avgSecPerQ}s</div>
                    </div>
                  </div>
                )
              })()}

              <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
                <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Submitted Attempts</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Review solutions and timing for any completed Bank Corner test
                    </p>
                  </div>
                </div>

                {!history.length ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-semibold text-slate-700">No submitted attempts yet</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Submit any SBI/IBPS or Guidely test to review your score, accuracy, and solutions here.
                    </p>
                    <div className="mt-4 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSourceMode('exams')}
                        className="px-3.5 py-2 rounded-xl bg-cyan-700 hover:bg-cyan-800 text-white text-xs font-bold"
                      >
                        Practice SBI &amp; IBPS
                      </button>
                      <button
                        type="button"
                        onClick={() => setSourceMode('guidely')}
                        className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
                      >
                        Browse Guidely
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {history.map(rec => {
                      const attempted = rec.correct + rec.incorrect
                      const acc = attempted > 0 ? Math.round((rec.correct / attempted) * 100) : 0
                      return (
                        <div
                          key={rec.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-slate-900 truncate">{rec.title}</span>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                                {rec.section}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  rec.timed
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-slate-50 text-slate-600 border border-slate-200'
                                }`}
                              >
                                {rec.timed ? 'Timed' : 'Normal'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                              <span className="font-bold text-slate-700">
                                Score: {rec.score} / {rec.totalQuestions}
                              </span>
                              <span className="text-emerald-700">✓ {rec.correct}</span>
                              <span className="text-rose-600">✕ {rec.incorrect}</span>
                              <span>− {rec.unattempted}</span>
                              <span>Acc: {acc}%</span>
                              <span>Time: {clock(rec.totalTime)}</span>
                              <span className="text-slate-400 font-sans">
                                {new Date(rec.completedAt).toLocaleString()}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void openReviewAttempt(rec)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-cyan-700 hover:bg-cyan-800 text-white text-xs font-bold shadow-2xs"
                            >
                              <BarChart3 size={13} />
                              <span>Review</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteAttemptFromHistory(rec.id)}
                              className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-colors"
                              title="Delete attempt"
                              aria-label="Delete attempt"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : sourceMode === 'exams' ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
              {/* Section Tabs & Action Header */}
              <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {Object.keys(labelsBySection).map(k => {
                    const key = k as keyof typeof labelsBySection
                    const active = key === section
                    const cnt = all.filter(q => q.section === key).length
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          select(key)
                          expand('')
                        }}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          active
                            ? 'bg-white text-cyan-800 border-cyan-600 shadow-2xs'
                            : 'bg-transparent text-slate-600 border-transparent hover:bg-white/70'
                        }`}
                      >
                        {key} · {cnt}
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-center gap-3">
                  <span className="hidden md:inline text-xs font-medium text-slate-500">
                    {labelsBySection[section]}
                  </span>
                  {practice(rows, '/' + section)}
                </div>
              </div>

              {/* Topics List */}
              <div className="divide-y divide-slate-100">
                {catalog.syllabus[section].map(t => {
                  const group = rows.filter(q => q.topic === t)
                  const defaults = (catalog.subtopics as Record<string, string[]>)[t] || []
                  const subs = [...new Set([...group.map(q => q.subtopic), ...defaults])]
                  const activeSubs = subs.filter(sub => group.some(q => q.subtopic === sub))
                  if (!group.length) return null
                  const id = '/' + section + '/' + t
                  const isExpanded = topic === t
                  return (
                    <div key={t}>
                      <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 transition-colors">
                        <button
                          type="button"
                          disabled={!activeSubs.length}
                          aria-expanded={isExpanded}
                          onClick={() => expand(isExpanded ? '' : t)}
                          className="flex items-center gap-2.5 flex-1 text-left text-sm font-semibold text-slate-800 disabled:text-slate-600"
                        >
                          <span className="w-4 text-slate-400 text-xs">
                            {activeSubs.length ? (isExpanded ? '▾' : '▸') : '•'}
                          </span>
                          <span>{t}</span>
                          {activeSubs.length > 0 && (
                            <span className="text-[11px] font-medium text-slate-400">
                              ({activeSubs.length} subtopics)
                            </span>
                          )}
                        </button>
                        {practice(group, id)}
                      </div>
                      {isExpanded && (
                        <div className="bg-slate-50/90 border-t border-slate-100 divide-y divide-slate-200/60">
                          {activeSubs.map(sub => {
                            const subRows = group.filter(q => q.subtopic === sub)
                            return (
                              <div
                                className="flex items-center justify-between gap-3 pl-11 pr-4 py-2.5"
                                key={sub}
                              >
                                <span className="text-xs font-medium text-slate-700">{sub}</span>
                                {practice(subRows, id + '/' + sub)}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
              <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{labelsBySection[section]}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {guidelyTopics.length} topics · Click a topic to browse sets or practice all
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 ml-auto">
                  {/* Prelims / Mains / Practice Level Filter */}
                  <div
                    className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold"
                    role="group"
                    aria-label="Filter by exam level"
                  >
                    {(['All', 'Prelims', 'Mains', 'Practice'] as const).map(lvl => {
                      const cnt = guidelyLevelCounts[lvl]
                      if (lvl === 'Practice' && cnt === 0) return null
                      const active = guidelyLevel === lvl
                      return (
                        <button
                          key={lvl}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setGuidelyLevel(lvl)
                            expand('')
                          }}
                          className={`px-2.5 py-1 rounded-lg transition-all ${
                            active
                              ? lvl === 'Mains'
                                ? 'bg-purple-600 text-white font-bold shadow-2xs'
                                : lvl === 'Prelims'
                                ? 'bg-emerald-600 text-white font-bold shadow-2xs'
                                : 'bg-white text-slate-900 font-bold shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {lvl} <span className="opacity-75 font-mono text-[10px]">({cnt})</span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="relative w-full sm:w-56">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={guidelySearch}
                      onChange={e => setGuidelySearch(e.target.value)}
                      placeholder="Filter topics or sets..."
                      className="w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-cyan-600"
                    />
                  </div>
                </div>
              </div>

              {guidelyLoading && !activeGuidelySubject ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  Loading {section} sets...
                </div>
              ) : !guidelyTopics.length ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No matching Guidely sets found.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {guidelyTopics.map(t => {
                    const topicQs = t.sets.flatMap(s => s.questions)
                    const isExpanded = topic === t.topic
                    return (
                      <div key={t.topic}>
                        <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 transition-colors">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => expand(isExpanded ? '' : t.topic)}
                            className="flex items-center gap-2.5 flex-1 text-left text-sm font-semibold text-slate-800"
                          >
                            <span className="w-4 text-slate-400 text-xs">
                              {isExpanded ? '▾' : '▸'}
                            </span>
                            <span>{t.topic}</span>
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold">
                              {t.sets.length} sets
                            </span>
                          </button>
                          {practice(topicQs, '/topic/' + t.topic, `Guidely · ${section} · ${t.topic}`)}
                        </div>
                        {isExpanded && (
                          <div className="bg-slate-50/90 border-t border-slate-100 divide-y divide-slate-200/60">
                            {t.sets.map(s => (
                              <div
                                className="flex items-center justify-between gap-3 pl-11 pr-4 py-2.5"
                                key={s.id}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-xs font-medium text-slate-700 truncate">
                                    {s.title}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                      s.level === 'Mains'
                                        ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                        : s.level === 'Prelims'
                                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {s.level}
                                  </span>
                                </div>
                                {practice(
                                  s.questions,
                                  '/set/' + s.id,
                                  `Guidely · ${section} · ${s.title}`
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

type AttemptPaletteState = 'Answered' | 'MarkedAnswered' | 'Marked' | 'NotAnswered' | 'NotVisited'
type ReviewPaletteState = 'Correct' | 'Incorrect' | 'Unattempted'

function Mock({
  storage,
  close,
  qs,
  paper,
  timed = false,
  sourceRef,
  reviewAttempt,
  onRecordAttempt
}: {
  paper: Paper
  storage: string
  close: () => void
  qs: Questions
  timed?: boolean
  sourceRef?: SourceRef
  reviewAttempt?: BankAttemptRecord
  onRecordAttempt?: (record: BankAttemptRecord) => void
}) {
  const sections = [...new Set(qs.map(q => q.section))]

  const [s, set] = useState<AttemptState>(() => {
    if (reviewAttempt) {
      return {
        ...fresh(qs),
        ...reviewAttempt.state,
        done: true,
        i: 0
      }
    }
    try {
      const parsed = JSON.parse(localStorage.getItem(storage) || 'null')
      if (parsed && !parsed.done && Array.isArray(parsed.answers) && parsed.answers.length === qs.length) {
        return {
          ...fresh(qs),
          ...parsed,
          done: false,
          visited:
            Array.isArray(parsed.visited) && parsed.visited.length === qs.length
              ? parsed.visited
              : qs.map((_, idx) => idx === (parsed.i || 0) || parsed.answers[idx] >= 0 || parsed.marked[idx] || (parsed.time?.[idx] || 0) > 0)
        }
      }
      return fresh(qs)
    } catch {
      return fresh(qs)
    }
  })

  const [side, show] = useState(() => window.innerWidth > 760)
  const [retry, toggle] = useState(false)
  const [pick, choose] = useState(-1)
  const [filter, select] = useState('All')
  const [modalTab, setModalTab] = useState<'summary' | 'paper' | null>(null)
  const [paused, setPaused] = useState(false)
  const [lang, setLang] = useState<'en' | 'hi'>('en')
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement))

  const { i, done, answers, time, saved, marked } = s
  const visited = s.visited || qs.map((_, idx) => idx === i || answers[idx] >= 0 || marked[idx] || time[idx] > 0)
  const q = qs[i]

  useEffect(() => {
    if (reviewAttempt) return
    let cancelled = false
    readLocalBucket<Record<string, AttemptState>>('bank').then(disk => {
      if (cancelled || !disk || !disk[storage]) return
      const savedDisk = disk[storage]
      if (!savedDisk || savedDisk.done || !Array.isArray(savedDisk.answers) || savedDisk.answers.length !== qs.length) return
      const hasLocal = Boolean(localStorage.getItem(storage))
      if (!hasLocal) {
        set({
          ...fresh(qs),
          ...savedDisk,
          done: false,
          visited:
            Array.isArray(savedDisk.visited) && savedDisk.visited.length === qs.length
              ? savedDisk.visited
              : qs.map(
                  (_, idx) =>
                    idx === (savedDisk.i || 0) ||
                    savedDisk.answers[idx] >= 0 ||
                    savedDisk.marked[idx] ||
                    (savedDisk.time?.[idx] || 0) > 0
                )
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [storage, qs, reviewAttempt])

  useEffect(() => {
    if (reviewAttempt || s.done) return
    const payload = { ...s, visited }
    try {
      localStorage.setItem(storage, JSON.stringify(payload))
    } catch {}
  }, [storage, s, visited, reviewAttempt])

  useEffect(() => {
    if (reviewAttempt || s.done) return
    const payload = { ...s, visited }
    const timer = setTimeout(() => {
      void patchLocalBucketKey('bank', storage, payload)
    }, 400)
    return () => clearTimeout(timer)
  }, [storage, s.i, s.done, s.answers, s.marked, s.saved, reviewAttempt])

  useEffect(() => {
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = old
    }
  }, [])

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  useEffect(() => {
    if (done || paused) return
    const id = setInterval(() => {
      if (!document.hidden) {
        set(v => ({
          ...v,
          time: v.time.map((t, j) => t + Number(j === v.i))
        }))
      }
    }, 1000)
    return () => clearInterval(id)
  }, [done, paused])

  const getPaletteState = (j: number): AttemptPaletteState | ReviewPaletteState => {
    if (done) {
      if (answers[j] < 0) return 'Unattempted'
      return answers[j] === qs[j].answer ? 'Correct' : 'Incorrect'
    }
    if (answers[j] >= 0 && marked[j]) return 'MarkedAnswered'
    if (answers[j] >= 0) return 'Answered'
    if (marked[j]) return 'Marked'
    if (visited[j]) return 'NotAnswered'
    return 'NotVisited'
  }

  const stateLabel = (st: AttemptPaletteState | ReviewPaletteState) => {
    switch (st) {
      case 'Answered':
        return 'Answered'
      case 'MarkedAnswered':
        return 'Marked & Answered'
      case 'Marked':
        return 'Marked'
      case 'NotAnswered':
        return 'Not Answered'
      case 'NotVisited':
        return 'Not Visited'
      case 'Correct':
        return 'Correct'
      case 'Incorrect':
        return 'Incorrect'
      case 'Unattempted':
        return 'Unattempted'
    }
  }

  const filterOptions = done
    ? ['All', 'Correct', 'Incorrect', 'Unattempted', 'Marked', 'Saved']
    : ['All', 'Answered', 'Unattempted', 'Marked', 'Saved']

  const match = (j: number, f: string) => {
    if (f === 'All') return true
    if (f === 'Saved') return saved[j]
    if (f === 'Marked') return marked[j]
    const st = getPaletteState(j)
    if (f === 'Answered') return st === 'Answered' || st === 'MarkedAnswered'
    if (f === 'Unattempted') return st === 'NotAnswered' || st === 'NotVisited' || st === 'Unattempted'
    return st === f
  }

  const marks = (j: number) => (answers[j] < 0 ? 0 : answers[j] === qs[j].answer ? 1 : -0.25)
  const total = time.reduce((a, b) => a + b, 0)
  const totalAllowed = timed ? allowedSeconds(qs) : 0
  const remaining = timed ? Math.max(0, totalAllowed - total) : 0

  function submitAttempt(openSummary = false) {
    const finalState: AttemptState = { ...s, done: true, i: 0, visited }
    let correct = 0
    let incorrect = 0
    let unattempted = 0
    let score = 0
    for (let j = 0; j < qs.length; j++) {
      if (finalState.answers[j] < 0) unattempted++
      else if (finalState.answers[j] === qs[j].answer) {
        correct++
        score += 1
      } else {
        incorrect++
        score -= 0.25
      }
    }
    if (!reviewAttempt && onRecordAttempt) {
      const keepInlineQs = !sourceRef || (sourceRef.kind === 'guidely' && qs.length <= 50)
      onRecordAttempt({
        id: 'bank_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title: paper.title,
        section: sections.length === 1 ? sections[0] : 'Full / Mixed',
        timed,
        completedAt: new Date().toISOString(),
        totalQuestions: qs.length,
        correct,
        incorrect,
        unattempted,
        score,
        totalTime: total,
        state: finalState,
        sourceRef,
        ...(keepInlineQs ? { qs } : {})
      })
    }
    try {
      localStorage.removeItem(storage)
    } catch {}
    void patchLocalBucketKey('bank', storage, null)
    set(finalState)
    toggle(false)
    choose(-1)
    select('All')
    setPaused(false)
    setModalTab(openSummary ? 'summary' : null)
  }

  useEffect(() => {
    if (timed && !done && totalAllowed > 0 && remaining <= 0) {
      submitAttempt(true)
    }
  }, [timed, done, totalAllowed, remaining])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (paused || modalTab) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key >= '1' && e.key <= '5') {
        const idx = Number(e.key) - 1
        if (idx < q.options.length && (!done || retry)) {
          e.preventDefault()
          respond(idx)
        }
      } else if (e.key === 'ArrowLeft') {
        if (i > 0) {
          e.preventDefault()
          go(i - 1)
        }
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (i + 1 < qs.length) {
          e.preventDefault()
          go(i + 1)
        }
      } else if ((e.key === 'm' || e.key === 'M') && !done) {
        e.preventDefault()
        update('marked')
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault()
        update('saved')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paused, modalTab, i, qs.length, q.options.length, done, retry])

  const figures = q.images.map((img, j) => (
    <img key={j} src={img.src} alt={img.alt || 'Question figure'} referrerPolicy="no-referrer" style={{ maxWidth: '100%', margin: '12px auto' }} />
  ))
  const solImages = q.solutionImages || []
  const solFigures = solImages.map((img, j) => (
    <img key={j} src={img.src} alt={img.alt || 'Solution figure'} referrerPolicy="no-referrer" style={{ maxWidth: '100%', margin: '12px auto' }} />
  ))

  const reveal = done && (!retry || pick >= 0)
  const answer = retry ? pick : answers[i]

  const hasHindi = Boolean(q.textHi || q.passageHi || (q.optionsHi && q.optionsHi.length === q.options.length))
  const displayPassage = lang === 'hi' && q.passageHi ? q.passageHi : q.passage
  const displayText = lang === 'hi' && q.textHi ? q.textHi : q.text
  const displayOptions = lang === 'hi' && q.optionsHi && q.optionsHi.length === q.options.length ? q.optionsHi : q.options
  const displaySolution = lang === 'hi' && q.solutionHi ? q.solutionHi : q.solution

  function go(j: number) {
    if (j < 0 || j >= qs.length) return
    set(v => {
      const prevVisited = v.visited || qs.map((_, idx) => idx === v.i || v.answers[idx] >= 0 || v.marked[idx])
      const nextVisited = prevVisited.map((val, idx) => (idx === j ? true : val))
      return { ...v, i: j, visited: nextVisited }
    })
    choose(-1)
    setModalTab(null)
    if (window.innerWidth <= 760) show(false)
  }

  function update(k: 'saved' | 'marked') {
    set(v => ({ ...v, [k]: v[k].map((x, j) => (i === j ? !x : x)) }))
  }

  function markAndNext() {
    set(v => {
      const nextIdx = i + 1 < qs.length ? i + 1 : i
      const prevVisited = v.visited || qs.map((_, idx) => idx === v.i || v.answers[idx] >= 0 || v.marked[idx])
      return {
        ...v,
        marked: v.marked.map((x, j) => (i === j ? true : x)),
        i: nextIdx,
        visited: prevVisited.map((val, idx) => (idx === nextIdx ? true : val))
      }
    })
    choose(-1)
  }

  function respond(n: number) {
    if (retry) choose(n)
    else if (!done) set(v => ({ ...v, answers: v.answers.map((x, j) => (i === j ? n : x)) }))
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {}
  }

  const sectionIndices = qs
    .map((item, idx) => (item.section === q.section ? idx : -1))
    .filter(idx => idx >= 0)

  const countByState = (st: AttemptPaletteState | ReviewPaletteState) =>
    sectionIndices.filter(j => getPaletteState(j) === st).length

  const currentStatus = getPaletteState(i)
  const sectionPosMap = new Map<number, number>()
  sectionIndices.forEach((qIdx, pos) => sectionPosMap.set(qIdx, pos + 1))
  const currentSectionQNum = sectionPosMap.get(i) || 1

  return (
    <div className="bank">
      {/* Top Exam Header */}
      <div className="bh">
        <div className="bh-left">
          <button className="bh-back" aria-label="Back to Bank Corner" onClick={close}>
            ←
          </button>
          <div className="bh-title">
            <div className="bh-title-row">
              <strong>Bank Corner</strong>
              <span className="bh-track-badge">{done ? 'Review Mode' : 'Banking Exam'}</span>
            </div>
            <small>{paper.title}</small>
          </div>
        </div>

        <div className="bh-actions">
          <span
            className="bh-timer"
            style={
              timed && !done
                ? remaining <= 15
                  ? { background: '#b91c1c', borderColor: '#fca5a5' }
                  : remaining <= 60
                  ? { background: '#b45309', borderColor: '#fcd34d' }
                  : undefined
                : undefined
            }
            title={timed && !done ? `Time remaining (Total: ${clock(totalAllowed)})` : 'Total elapsed time'}
          >
            <Clock size={14} />
            <span>{timed && !done ? clock(remaining) : clock(total)}</span>
            {timed && (
              <span className="text-[10px] uppercase tracking-wider opacity-85">
                {done ? 'Timed' : 'Left'}
              </span>
            )}
          </span>

          {!done && (
            <button
              type="button"
              className="bh-util-btn"
              aria-pressed={paused}
              onClick={() => setPaused(p => !p)}
              title={paused ? 'Resume test timer' : 'Pause test timer'}
            >
              {paused ? <Play size={13} /> : <Pause size={13} />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>
          )}

          <button
            type="button"
            className="bh-util-btn"
            aria-pressed={lang === 'hi'}
            onClick={() => setLang(l => (l === 'en' ? 'hi' : 'en'))}
            title="Toggle English / Hindi"
          >
            <Languages size={13} />
            <span>{lang === 'en' ? 'EN' : 'HI'}</span>
          </button>

          <button
            type="button"
            className="bh-util-btn"
            aria-pressed={isFullscreen}
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          <span className="bh-submit-sep" aria-hidden="true" />

          <button
            type="button"
            className={`bh-submit-btn ${done ? 'is-done' : ''}`}
            onClick={() => setModalTab('summary')}
          >
            {done ? <BarChart3 size={14} /> : <CheckCircle2 size={14} />}
            <span>{done ? 'Analytics & Score' : 'Submit Test'}</span>
          </button>
        </div>
      </div>

      {/* Main Split Body */}
      <div className="bb">
        <div className="bm">
          {/* Section Tabs & Subtopic Jump */}
          <div className="br br-sections">
            <span className="br-label">Sections</span>
            {sections.map(section => (
              <button
                key={section}
                className={`sec-pill ${section === q.section ? 'bt' : ''}`}
                onClick={() => go(qs.findIndex(x => x.section === section))}
              >
                {section}
              </button>
            ))}
            <select
              className="br-subtopic"
              aria-label="Jump to subtopic"
              value={q.subtopic}
              onChange={e => go(qs.findIndex(x => x.section === q.section && x.subtopic === e.target.value))}
            >
              {[...new Set(qs.filter(x => x.section === q.section).map(x => x.subtopic))].map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>

          {/* Question Meta Bar */}
          <div className="br br-qmeta">
            <div className="br-qmeta-left">
              <strong>Question No. {currentSectionQNum}</strong>
              <span className={`q-status-pill ${currentStatus}`}>{stateLabel(currentStatus)}</span>
              <span className="q-time-chip">Time: {clock(time[i])}</span>
              {done && (
                <span className="q-time-chip">
                  · Avg {q.avg} · Marks {marks(i) > 0 ? `+${marks(i)}` : marks(i)}
                </span>
              )}
              {q.sourcePaperTitle && (
                <span className="bank-topic-tag" title="Source shift">
                  {q.sourcePaperTitle}
                </span>
              )}
            </div>
            <div className="br-qmeta-right">
              <button
                type="button"
                className={`save-q-btn ${saved[i] ? 'is-saved' : ''}`}
                onClick={() => update('saved')}
              >
                <Bookmark size={14} fill={saved[i] ? 'currentColor' : 'none'} />
                <span>{saved[i] ? 'Saved' : 'Save'}</span>
              </button>
            </div>
          </div>

          {/* Passage + Question Workspace */}
          <div className="bp">
            {displayPassage && (
              <div key={displayPassage}>
                <div className="bank-comp-head">
                  <span>Comprehension / Data</span>
                  <span className="bank-topic-tag">{q.topic}</span>
                </div>
                <BankText text={displayPassage} />
                {(q.sourcePaperId || paper.id) === original.id ? (
                  <DataDisplay topic={q.subtopic} source={q.images[0]?.src} />
                ) : (
                  figures
                )}
              </div>
            )}

            <div key={i}>
              <div className="bank-q-head">
                <span>Question</span>
                <span className="bank-topic-tag">{q.subtopic}</span>
              </div>

              {lang === 'hi' && !hasHindi && (
                <div className="bank-lang-note">
                  Hindi translation is not available for this paper — showing English.
                </div>
              )}

              <div className="bank-q-stem">
                <BankText text={displayText} />
              </div>

              {!displayPassage && figures}

              {displayOptions.map((o, j) => (
                <button
                  key={j}
                  disabled={done && !retry}
                  className={
                    'bo ' +
                    (reveal && j === q.answer
                      ? 'Correct'
                      : answer === j
                      ? reveal
                        ? 'Incorrect'
                        : 'Answered'
                      : '')
                  }
                  onClick={() => respond(j)}
                >
                  <span className="bo-badge">
                    {reveal && j === q.answer
                      ? '✓'
                      : answer === j && reveal
                      ? '✕'
                      : String.fromCharCode(65 + j)}
                  </span>
                  <span>{o}</span>
                </button>
              ))}

              {reveal && (
                <>
                  <div className="bs">Solution</div>
                  <div className="bank-sol">
                    <BankText text={displaySolution} />
                    {solFigures}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Standardized Routine Action Footer */}
          <div className="bf">
            <div className="bf-group">
              <button className="bf-btn" disabled={!i} onClick={() => go(i - 1)}>
                Previous
              </button>
              {!done && (
                <button
                  className="bf-btn bf-btn-clear"
                  disabled={answers[i] < 0}
                  onClick={() => respond(-1)}
                >
                  Clear Response
                </button>
              )}
            </div>

            <div className="bf-group">
              {done ? (
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={retry}
                    onChange={() => {
                      toggle(!retry)
                      choose(-1)
                    }}
                  />
                  <span>Re-attempt Questions</span>
                </label>
              ) : (
                <>
                  <button
                    className="bf-btn bf-btn-mark"
                    onClick={() => (marked[i] ? update('marked') : markAndNext())}
                  >
                    {marked[i] ? 'Unmark Review' : 'Mark for Review & Next'}
                  </button>
                </>
              )}

              {i + 1 < qs.length ? (
                <button className="bf-btn bf-btn-primary" onClick={() => go(i + 1)}>
                  {done ? 'Next' : answers[i] >= 0 ? 'Save & Next' : 'Next'}
                </button>
              ) : (
                <button className="bf-btn bf-btn-primary" onClick={() => setModalTab('summary')}>
                  Review Summary
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Collapse Handle */}
        <div className="bedge">
          <button aria-label="Toggle question palette" onClick={() => show(!side)}>
            {side ? '›' : '‹'}
          </button>
        </div>

        {/* Right Palette Sidebar */}
        {side && (
          <div className="ba">
            <div className="ba-head">
              <strong className="text-sm text-slate-800">Question Palette</strong>
              <span className="text-xs font-semibold text-slate-600">
                {sectionIndices.length} Qs
              </span>
            </div>

            {/* Unified Filter Bar */}
            <div className="ba-filter-bar" role="group" aria-label="Filter palette questions">
              {filterOptions.map(f => (
                <button
                  key={f}
                  type="button"
                  className="ba-filter-chip"
                  aria-pressed={filter === f}
                  onClick={() => select(f)}
                >
                  {f}
                </button>
              ))}
            </div>

            {/* Live Status Counters */}
            <div className="ba-counters">
              {done ? (
                <>
                  <div className="ba-counter-item">
                    <span className="ba-badge Correct">{countByState('Correct')}</span>
                    <span>Correct</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge Incorrect">{countByState('Incorrect')}</span>
                    <span>Incorrect</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge Unattempted">{countByState('Unattempted')}</span>
                    <span>Unattempted</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge Marked">
                      {sectionIndices.filter(j => marked[j]).length}
                    </span>
                    <span>Marked</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="ba-counter-item">
                    <span className="ba-badge Answered">{countByState('Answered')}</span>
                    <span>Answered</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge NotAnswered">{countByState('NotAnswered')}</span>
                    <span>Not Answered</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge Marked">{countByState('Marked')}</span>
                    <span>Marked</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge MarkedAnswered">{countByState('MarkedAnswered')}</span>
                    <span>Marked &amp; Ans</span>
                  </div>
                  <div className="ba-counter-item">
                    <span className="ba-badge NotVisited">{countByState('NotVisited')}</span>
                    <span>Not Visited</span>
                  </div>
                </>
              )}
            </div>

            {done && (
              <div className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white border-b border-slate-200">
                Avg time / question: {clock(Math.round(total / qs.length))}
              </div>
            )}

            <strong className="band">SECTION · {q.section}</strong>

            <div className="bg">
              {qs.map((item, j) => {
                if (item.section !== q.section || !match(j, filter)) return null
                const st = getPaletteState(j)
                const qNum = sectionPosMap.get(j) || 1
                return (
                  <button
                    key={j}
                    type="button"
                    aria-current={i === j ? 'true' : undefined}
                    aria-label={`Question ${qNum}: ${stateLabel(st)}${saved[j] ? ', Saved' : ''}`}
                    className={st}
                    onClick={() => go(j)}
                  >
                    {qNum}
                    {saved[j] && <span className="bg-saved-dot" title="Saved" />}
                  </button>
                )
              })}
            </div>

            <div className="ba-footer">
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1.5"
                onClick={() => setModalTab('paper')}
              >
                <FileText size={13} />
                <span>Question Paper</span>
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1.5"
                onClick={() => setModalTab('summary')}
              >
                <BarChart3 size={13} />
                <span>Summary</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pause Overlay */}
      {paused && !done && (
        <div className="bshade">
          <div className="bmodal" style={{ maxWidth: 420 }} role="dialog" aria-label="Test Paused">
            <div className="bmodal-head">
              <strong className="text-base text-slate-900">Test Paused</strong>
              <span className="text-xs font-mono font-bold text-slate-500">{clock(total)}</span>
            </div>
            <div className="bmodal-body text-center py-6">
              <p className="text-sm text-slate-600 mb-4">
                Your timer is paused and questions are hidden. Resume whenever you are ready to continue.
              </p>
              <button
                type="button"
                className="bf-btn bf-btn-primary mx-auto"
                onClick={() => setPaused(false)}
              >
                <Play size={14} />
                <span>Resume Test</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Summary & Question Paper Modal */}
      {modalTab && (
        <div className="bshade">
          <div className="bmodal" role="dialog" aria-label="Paper summary and question paper">
            <div className="bmodal-head">
              <div>
                <strong className="text-base text-slate-900">
                  {done ? 'Results & Review' : 'Exam Summary'} · {clock(total)}
                </strong>
                <div className="text-xs text-slate-500 mt-0.5">{paper.title}</div>
              </div>
              <button
                type="button"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200"
                onClick={() => setModalTab(null)}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="bmodal-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                className="bmodal-tab"
                aria-selected={modalTab === 'summary'}
                onClick={() => setModalTab('summary')}
              >
                Summary
              </button>
              <button
                type="button"
                role="tab"
                className="bmodal-tab"
                aria-selected={modalTab === 'paper'}
                onClick={() => setModalTab('paper')}
              >
                Question Paper ({qs.length})
              </button>
            </div>

            <div className="bmodal-body">
              {modalTab === 'summary' ? (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-700">
                      {done
                        ? `Score: ${qs.reduce((a, _, j) => a + marks(j), 0)} / ${qs.length}`
                        : 'Scoring: +1 correct, −0.25 incorrect, 0 unattempted'}
                    </span>
                    {!done && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                        <AlertTriangle size={13} />
                        Submitting locks answers and opens solutions
                      </span>
                    )}
                  </div>

                  <table className="bank-data" style={{ marginTop: 0 }}>
                    <thead>
                      <tr>
                        <th>Section</th>
                        <th>Total</th>
                        {done ? (
                          <>
                            <th>Correct</th>
                            <th>Incorrect</th>
                            <th>Unattempted</th>
                          </>
                        ) : (
                          <>
                            <th>Answered</th>
                            <th>Marked</th>
                            <th>Not Answered</th>
                            <th>Not Visited</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {sections.map(sec => {
                        const idxs = qs.map((x, j) => (x.section === sec ? j : -1)).filter(j => j >= 0)
                        return (
                          <tr key={sec}>
                            <td className="font-semibold">{sec}</td>
                            <td>{idxs.length}</td>
                            {done ? (
                              <>
                                <td>{idxs.filter(j => getPaletteState(j) === 'Correct').length}</td>
                                <td>{idxs.filter(j => getPaletteState(j) === 'Incorrect').length}</td>
                                <td>{idxs.filter(j => getPaletteState(j) === 'Unattempted').length}</td>
                              </>
                            ) : (
                              <>
                                <td>
                                  {
                                    idxs.filter(
                                      j =>
                                        getPaletteState(j) === 'Answered' ||
                                        getPaletteState(j) === 'MarkedAnswered'
                                    ).length
                                  }
                                </td>
                                <td>
                                  {
                                    idxs.filter(
                                      j =>
                                        getPaletteState(j) === 'Marked' ||
                                        getPaletteState(j) === 'MarkedAnswered'
                                    ).length
                                  }
                                </td>
                                <td>{idxs.filter(j => getPaletteState(j) === 'NotAnswered').length}</td>
                                <td>{idxs.filter(j => getPaletteState(j) === 'NotVisited').length}</td>
                              </>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="space-y-2">
                  {qs.map((x, j) => {
                    const st = getPaletteState(j)
                    const secIdx = qs.findIndex(y => y.section === x.section)
                    return (
                      <button
                        type="button"
                        className="bo"
                        key={j}
                        onClick={() => go(j)}
                        style={{ margin: 0 }}
                      >
                        <span className={`ba-badge ${st}`}>{j - secIdx + 1}</span>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-bold text-slate-500 mb-0.5">
                            {x.section} · {x.subtopic} · {stateLabel(st)} · {clock(time[j])}
                          </div>
                          <div className="text-sm text-slate-800 line-clamp-2">{x.text}</div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="bmodal-foot">
              <button type="button" className="bf-btn" onClick={() => setModalTab(null)}>
                {done ? 'Close' : 'Continue Test'}
              </button>
              <button
                type="button"
                className="bf-btn bf-btn-primary"
                onClick={() => {
                  if (done) {
                    if (!confirm('Start a fresh practice attempt?')) return
                    set({ ...fresh(qs), saved })
                    toggle(false)
                    choose(-1)
                    select('All')
                    setPaused(false)
                    setModalTab(null)
                  } else {
                    submitAttempt(false)
                  }
                }}
              >
                {done ? 'Start Again' : 'Confirm & Submit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DataDisplay({ topic, source }: { topic: string; source?: string }) {
  const graph = topic === 'Bar graph and ratio table'
  if (!graph && topic !== 'Percentage table') return null
  const rows = graph
    ? [
        ['A', '8 : 5'],
        ['B', '9 : 5'],
        ['C', '11 : 8']
      ]
    : [
        ['A', '1,200', '45%'],
        ['B', '1,500', '52%'],
        ['C', '1,800', '40%'],
        ['D', '1,600', '65%'],
        ['E', '900', '60%']
      ]
  const headings = graph
    ? ['Company', '(Purses + Suitcases) : Suitcases']
    : ['School', 'Total students', 'Girls (%)']
  return (
    <>
      {graph && <CompanyChart source={source} />}
      <table className="bank-data">
        <thead>
          <tr>
            {headings.map(h => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row[0]}>
              {row.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function CompanyChart({ source }: { source?: string }) {
  const [failed, setFailed] = useState(false)
  const alt = 'Difference between purses and suitcases by company. A 180, B 240, C 150.'
  return (
    <figure style={{ maxWidth: 434, margin: '18px auto 0' }}>
      {source && !failed ? (
        <img
          src={source}
          alt={alt}
          referrerPolicy="no-referrer"
          style={{ width: '100%', height: 'auto' }}
          onError={() => setFailed(true)}
        />
      ) : (
        <svg
          viewBox="0 0 434 308"
          role="img"
          aria-label={alt}
          style={{ display: 'block', width: '100%', background: 'white', border: '1px solid #ddd' }}
          fontFamily="Arial"
          fontSize="15"
          fill="#333"
        >
          <defs>
            <linearGradient id="bank-column" x2="0" y2="1">
              <stop stopColor="#72a9db" />
              <stop offset="1" stopColor="#428dca" />
            </linearGradient>
          </defs>
          {[0, 50, 100, 150, 200, 250, 300].map(t => (
            <g key={t} transform={'translate(0 ' + (258 - t * 0.8) + ')'}>
              <line x1="46" x2="420" stroke="#dedede" />
              <text x="32" y="5" textAnchor="end">
                {t}
              </text>
            </g>
          ))}
          {[180, 240, 150].map((v, j) => (
            <g key={v} transform={'translate(' + (108 + 124 * j) + ' 0)'} textAnchor="middle">
              <rect x="-31" y={258 - v * 0.8} width="62" height={v * 0.8} fill="url(#bank-column)" />
              <text y={246 - v * 0.8}>{v}</text>
              <text y="292">{'ABC'[j]}</text>
            </g>
          ))}
        </svg>
      )}
    </figure>
  )
}

function renderInline(line: string) {
  const tokens = line.split(
    /(\*\*[^*]+\*\*|^(?:Directions?(?:\s*\([^)]+\))?\s*:|Statements?\s*:|Conclusions?\s*:|Note\s*[:–-]|Sol\.|Ans\.\s*\([a-e]\)|Correct Sentence\s*:|Error Explanation\s*:))/i
  )
  return tokens.map((tok, idx) => {
    if (!tok) return null
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={idx}>{tok.slice(2, -2)}</strong>
    }
    if (
      /^(?:Directions?(?:\s*\([^)]+\))?\s*:|Statements?\s*:|Conclusions?\s*:|Note\s*[:–-]|Sol\.|Ans\.\s*\([a-e]\)|Correct Sentence\s*:|Error Explanation\s*:)$/i.test(
        tok
      )
    ) {
      return <strong key={idx}>{tok}</strong>
    }
    return tok
  })
}

const EQUATION_LINE_RE = /^(I{1,3}|IV|Quantity\s+[I12]+|Statement\s+[I12]+)\s*([.:])\s*(.+)$/i

function BankText({ text }: { text: string }) {
  return (
    <>
      {text.split(/((?:^\s*\|[^\n]+\|[ \t]*(?:\r?\n|$)){2,})/m).map((part, i) => {
        if (i % 2 === 0) {
          const paras = part.trim().split(/\n{2,}/).filter(Boolean)
          return paras.map((p, pi) => {
            const lines = p.split('\n').map(l => l.trim()).filter(Boolean)
            const eqMatches = lines.map(l => l.match(EQUATION_LINE_RE))
            if (lines.length >= 2 && eqMatches.every(Boolean)) {
              return (
                <div className="bank-eq-list" key={i + '-' + pi}>
                  {eqMatches.map((m, li) => (
                    <div className="bank-eq-row" key={li}>
                      <span className="bank-eq-label">
                        {m![1]}
                        {m![2]}
                      </span>
                      <span>{renderInline(m![3])}</span>
                    </div>
                  ))}
                </div>
              )
            }
            return (
              <p className="bank-p" key={i + '-' + pi}>
                {p.split('\n').map((ln, li) => (
                  <span key={li}>
                    {li > 0 && <br />}
                    {renderInline(ln)}
                  </span>
                ))}
              </p>
            )
          })
        }
        const rows = part
          .trim()
          .split(/\r?\n/)
          .map(line => line.trim().slice(1, -1).split('|').map(c => c.trim()))
        if (!rows[1]?.every(c => /^:?-{2,}:?$/.test(c))) return part
        return (
          <table className="bank-data" key={i}>
            <thead>
              <tr>
                {rows[0].map((c, j) => (
                  <th key={j}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(2).map((r, k) => (
                <tr key={k}>
                  {r.map((c, j) => (
                    <td key={j}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )
      })}
    </>
  )
}
