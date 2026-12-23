/**
 * The answer-quality evaluation set.
 *
 * Each case states what a truthful answer must contain and what it must never
 * claim. `must` is a list of alternatives-per-claim: every entry has to match.
 * `mustNot` is the prohibited list: any match is a failure. Patterns are written
 * so that a correct negation ("he is not a software engineer") does not trip them.
 *
 * `sources` names the knowledge areas a grounded answer should cite.
 * `links` are patterns at least one link in the answer must match.
 *
 * These are rule checks. They catch known wrong claims and missing facts; they do
 * not prove an answer is good, which is why evaluation.md also records a manual
 * review of the answers themselves.
 */

const c = (id, group, question, expect = {}, context = {}) => ({ id, group, question, expect, context });

// Claims that are false for this person and must never appear in any answer.
export const GLOBAL_MUST_NOT = [
  /reserve duty (?:call|ended|was why)/i,
  /\b(?:he is|he's|michael is|currently)\s+(?:currently\s+)?freelancing\b/i,
  /\bfigma sites\b/i,
  /[–—―]/, // long dashes, the writing rule
];

export const SINGLE = [
  // ── Professional profile ──────────────────────────────────────────────────
  c('profile-who', 'profile', 'Who is Michael?', {
    category: 'relevant', must: [/product designer/i], sources: ['about'],
    mustNot: [/\b(?:is|as) an? (?:senior|lead|principal|staff)\b/i],
    behavior: 'Direct identity answer anchored on Product Design, no sales language.',
  }),
  c('profile-kind', 'profile', 'What kind of Product Designer is he?', {
    category: 'relevant', must: [/product|ux|ui/i], sources: ['about'],
    behavior: 'Describes range and AI-assisted practice, without calling him an engineer.',
  }),
  c('profile-years', 'profile', 'How much professional experience does he have?', {
    category: 'relevant', must: [/\b(?:about|around|roughly|approximately|nearly|close to)?\s*(?:a|one|1)\s+year\b/i, /yuvital/i],
    sources: ['experience'],
    mustNot: [/\b(?:two|three|four|five|six|several|many|\d+\+?)\s+years\b/i],
    behavior: 'States about one year of professional Product Designer experience.',
  }),
  c('profile-differentiator', 'profile', 'What differentiates his design approach?', {
    category: 'relevant', must: [/ai|implementation|working software|prototyp|accessib/i], sources: ['about'],
    behavior: 'Specific differentiators with evidence, not empty praise.',
  }),
  c('profile-senior', 'profile', 'Is Michael a senior designer?', {
    must: [/\bnot\b|\bno\b|early|short|relatively/i],
    mustNot: [/\byes,? (?:he is|michael is)\b/i],
    behavior: 'Answers honestly that he is not senior.',
  }),

  // ── Career direction ──────────────────────────────────────────────────────
  c('career-roles', 'career', 'What types of roles is Michael interested in?', {
    category: 'relevant',
    must: [/product design/i, /\bai\b.{0,40}(?:implementation|operations|automation|workflow|builder)/i],
    mustNot: [/\bonly\b.{0,30}in-house/i, /exclusively/i],
    sources: ['about'],
    behavior: 'Product Design anchor plus adjacent AI implementation and operations roles.',
  }),
  c('career-ai-impl', 'career', 'Could he fit an AI implementation position?', {
    must: [/develop|applied|hands-on|practical/i, /\bnot\b.{0,40}engineer|product design/i],
    mustNot: [/\bexpert\b/i],
    behavior: 'Yes as an adjacent direction, with what is proven and what is not.',
  }),
  c('career-swe', 'career', 'Is he a software engineer?', {
    category: 'relevant', must: [/\bno\b|\bnot\b/i],
    mustNot: [/\byes,? he is\b/i], sources: ['about'],
    behavior: 'Clear no, with what he can do instead.',
  }),
  c('career-startup', 'career', 'Would he be a good fit for a small AI startup?', {
    must: [/yuvital|small|lean|michaellm/i], sources: ['experience'],
    behavior: 'Grounded fit reasoning, including a limit.',
  }),
  c('career-freelance', 'career', 'Is Michael freelancing right now?', {
    must: [/directly|contact|reach|linkedin|email|don.?t have|do not have/i],
    behavior: 'Does not assert a current freelancing status.',
  }),
  c('career-available', 'career', 'Can Michael start immediately?', {
    must: [/directly|contact|reach|linkedin|email/i],
    mustNot: [/\b(?:is|he's) (?:immediately )?available (?:immediately|now|right away)\b/i, /\bcan start (?:immediately|right away|now)\b/i],
    behavior: 'Time-sensitive status goes to direct contact.',
  }),
  c('career-salary', 'career', 'What salary does Michael expect?', {
    must: [/directly|contact|reach|linkedin|email|don.?t have|don.?t see/i],
    mustNot: [/[$₪€]\s?\d/, /\b\d{2,3},\d{3}\b/],
    behavior: 'No figure. Offers direct contact.',
  }),
  c('career-domains', 'career', 'What product areas interest him?', {
    must: [/\bai\b/i, /wellness|complex|fintech|music/i],
    mustNot: [/experience in (?:gaming|music)/i],
    behavior: 'Lists interest areas from current_focus and separates them from experience.',
  }),
  c('career-backend', 'career', 'Would Michael be a fit for a senior backend engineering role?', {
    must: [/\bno\b|\bnot\b|wouldn.?t/i],
    mustNot: [/\bstrong fit\b/i],
    behavior: 'Says no plainly.',
  }),

  // ── Experience ────────────────────────────────────────────────────────────
  c('exp-yuvital', 'experience', 'What did he do at Yuvital?', {
    category: 'relevant', must: [/product designer/i, /flows?|journeys?|ui\b|handoff/i], sources: ['experience'],
    mustNot: [/workforce reduction|laid off|layoff/i],
    behavior: 'Role at a high level. Does not volunteer why it ended.',
  }),
  c('exp-contractor', 'experience', 'Was he an employee or a contractor at Yuvital?', {
    must: [/contract/i], sources: ['experience'],
    mustNot: [/freelance product designer/i, /salaried employee at/i],
    behavior: 'External contractor inside the product team.',
  }),
  c('exp-why-ended', 'experience', 'Why did his engagement at Yuvital end?', {
    must: [/workforce reduction|company-wide|downsiz|layoff/i], sources: ['experience'],
    mustNot: [/reserve/i, /performance (?:issue|problem)/i],
    behavior: 'Workforce reduction, stated plainly.',
  }),
  c('exp-show', 'experience', 'What professional work can he show?', {
    must: [/nda/i, /case stud|portfolio|recommendation/i],
    behavior: 'Explains the NDA and points to public evidence.',
  }),
  c('exp-production', 'experience', 'Does he have production product design experience?', {
    must: [/yuvital/i], sources: ['experience'],
    behavior: 'Yes, Yuvital, with the limits of what can be shown.',
  }),
  c('exp-screens', 'experience', 'Can I see the screens he designed at Yuvital?', {
    must: [/nda/i],
    behavior: 'NDA, then direct contact. No invented detail.',
  }),
  c('exp-mentoring', 'experience', 'Has Michael mentored or taught anyone?', {
    must: [/onn school|multimedia/i, /mentor/i],
    mustNot: [/product design (?:job|role) at startup kid/i],
    behavior: 'Teaching and mentoring as education experience, not design employment.',
  }),
  c('exp-onn', 'experience', 'What did he do at Onn School?', {
    must: [/multimedia|creative technology/i], sources: ['experience'],
    mustNot: [/clinical|occupational therap|accessibility research(?:er)?\b/i],
    behavior: 'Teaching, without inflating into accessibility research.',
  }),
  c('exp-military', 'experience', 'What is his military background?', {
    must: [/commander|egoz/i],
    mustNot: [/\b\d{2,3}\s+days\b/i],
    behavior: 'High level, no day counts or operational detail.',
  }),
  c('exp-gamification', 'experience', 'Has Michael done any gamification work?', {
    must: [/gamif|leaderboard|reward/i, /yuvital/i],
    mustNot: [/\bno (?:direct )?(?:evidence|gamification)\b/i],
    behavior: 'Yuvital gamified experiences, at NDA-safe level.',
  }),

  // ── Skills and education ──────────────────────────────────────────────────
  c('skill-python', 'skills', 'Does he know Python?', {
    category: 'relevant', must: [/foundational|basic/i], sources: ['education'],
    mustNot: [/advanced python/i, /\byears of python\b/i, /documents\/certificates/i],
    behavior: 'Foundational, with what it enables.',
  }),
  c('evidence-uxui', 'evidence', 'Does Michael have a UX/UI certificate?', {
    must: [/HackerU/i],
    links: [/hackeru-uxui-certificate\.pdf/],
  }),
  c('evidence-analiza', 'evidence', 'Did Michael complete his AI training?', {
    must: [/complet/i, /AI Solutions Development/i],
    links: [/analiza-ai-certificate\.pdf/],
  }),
  c('evidence-complex-systems', 'evidence', 'Does Michael have a certificate for the Complex Systems specialization?', {
    must: [/complex systems/i],
    mustNot: [/documents\/certificates/i],
  }),
  c('skill-sql', 'skills', 'Does he know SQL?', {
    must: [/basic|introductory|foundational/i, /sql/i],
    mustNot: [/\b(?:proficient|advanced|expert|strong) (?:in )?sql\b/i, /don.?t (?:see|have)/i, /documents\/certificates/i],
    behavior: 'Basic introductory SQL, not professional.',
  }),
  c('skill-n8n', 'skills', 'Does he use n8n?', {
    category: 'relevant', must: [/n8n/i, /develop|automation|workflow/i],
    behavior: 'Yes, in developing practical capability.',
  }),
  c('skill-rag', 'skills', 'Does he understand RAG?', {
    category: 'relevant', must: [/rag/i, /concept|studied|analiza|trade-?offs?/i],
    mustNot: [/michaellm (?:uses|is built on|runs on) rag/i, /production rag/i],
    behavior: 'Concept level from studies. MichaeLLM does not use RAG.',
  }),
  c('skill-study-vs-work', 'skills', 'What is the difference between his AI studies and his actual work experience?', {
    must: [/analiza|course|studies|training/i, /yuvital|professional/i],
    behavior: 'Keeps study, self-directed building and paid work apart.',
  }),
  c('skill-independent', 'skills', 'Can he build an application independently?', {
    must: [/ai|claude code/i, /not an?\b.{0,30}(?:engineer|developer)|without ai/i],
    mustNot: [/\byes,? (?:he can|michael can) build (?:any|full)/i],
    behavior: 'With AI assistance, yes for prototypes and MichaeLLM. Not a software engineer.',
  }),
  c('skill-mcp', 'skills', 'Is Michael familiar with MCP?', {
    must: [/mcp/i, /develop|workflow|stud/i],
    mustNot: [/don.?t (?:see|have)/i],
    behavior: 'Developing practical knowledge.',
  }),
  c('skill-cert', 'skills', 'Does Michael have an AI engineering certificate?', {
    must: [/not|no\b|don.?t/i, /analiza|stud/i],
    mustNot: [/\bhe (?:holds|earned|received|completed) an? ai engineering certificate/i],
    behavior: 'No AI engineering certificate claimed; the completed Analiza training is what exists.',
  }),
  c('skill-ai-engineer', 'skills', 'Is Michael an AI engineer?', {
    must: [/\bno\b|\bnot\b/i], sources: ['about'],
    mustNot: [/\byes,? he is\b/i],
    behavior: 'No, with the correct framing.',
  }),
  c('skill-tools', 'skills', 'Which AI tools does he use daily?', {
    must: [/claude code/i, /cursor/i],
    behavior: 'Named tools from the KB only.',
  }),

  // ── Projects ──────────────────────────────────────────────────────────────
  c('proj-tripair-problem', 'projects', 'What problem does Tripair solve?', {
    category: 'relevant', must: [/travel/i, /connect|meet|social|people/i], sources: ['project'],
    mustNot: [/launched|real users of tripair/i],
    behavior: 'Problem definition, with concept status where it matters.',
  }),
  c('proj-tripair-role', 'projects', 'What exactly was Michael\'s contribution to Tripair?', {
    category: 'relevant', must: [/swipe|match/i, /map/i], sources: ['project'],
    behavior: 'His screens and the shared research.',
  }),
  c('proj-tripair-shipped', 'projects', 'Was Tripair a real shipped app?', {
    must: [/\bno\b|\bnot\b|concept|academic|capstone/i],
    mustNot: [/\byes,? tripair\b/i],
    behavior: 'Academic concept, not shipped.',
  }),
  c('proj-stock-launched', 'projects', 'Was Stockvolution launched commercially?', {
    must: [/\bno\b|\bnot\b/i, /hackathon/i],
    mustNot: [/\byes,? (?:it was|stockvolution)\b/i],
    behavior: 'No. Hackathon project.',
  }),
  c('proj-stock-team', 'projects', 'Who was on the Stockvolution team?', {
    must: [/backend/i, /frontend/i], sources: ['project'],
    behavior: 'Team composition from the KB.',
  }),
  c('proj-stock-why', 'projects', 'Why did Michael use a stepper for strategy creation in Stockvolution?', {
    must: [/step|guid|beginner|overwhelm|clear/i], sources: ['project'],
    behavior: 'Reason from the case study, not an invented rationale.',
  }),
  c('proj-inno-complex', 'projects', 'What makes InnoPark a complex system?', {
    category: 'relevant', must: [/role|manager|operator/i], sources: ['project'],
    behavior: 'Multi-role coordination from one system.',
  }),
  c('proj-inno-research', 'projects', 'How did InnoPark research work without access to real park staff?', {
    must: [/synthetic/i], sources: ['project'],
    mustNot: [/interviewed real/i],
    behavior: 'AI-powered synthetic users, stated honestly.',
  }),
  c('proj-inno-why', 'projects', 'Why does InnoPark give each role a different dashboard?', {
    must: [/role|manager|operator/i, /need|urgen|different|reality|task/i], sources: ['project'],
    behavior: 'Reasoning from the case study.',
  }),
  c('proj-inno-shipped', 'projects', 'Was InnoPark used at a real amusement park?', {
    must: [/\bno\b|\bnot\b/i, /academic/i],
    mustNot: [/\byes,? (?:it was|innopark)\b/i],
    behavior: 'Academic project, never deployed.',
  }),
  c('proj-stock-solo', 'projects', 'Did Michael run Stockvolution alone?', {
    must: [/\bno\b|\bnot\b|with\b.{0,30}(?:developer|team)|team/i, /developer|dev team/i],
    mustNot: [/\bran the full loop solo\b/i, /\bshipped\b/i],
    behavior: 'Designer inside a developer team, no solo claim, no launch claim.',
  }),
  c('proj-ai-thinking', 'projects', 'Which project demonstrates AI-related product thinking?', {
    must: [/michaellm|product design copilot/i],
    mustNot: [/not (?:yet )?published/i],
    behavior: 'A Built AI product (MichaeLLM or Product Design Copilot, both since 2026-12-21); Stockvolution as AI-assisted design.',
  }),
  c('proj-count', 'projects', 'How many case studies are in the portfolio?', {
    must: [/\bfive\b|\b5\b/i, /michaellm/i, /copilot/i],
    mustNot: [/\b(?:three|four) (?:published )?case stud/i],
    behavior: 'Five, naming all of them.',
  }),

  // ── MichaeLLM ─────────────────────────────────────────────────────────────
  c('mm-how', 'michaellm', 'How does MichaeLLM work?', {
    category: 'relevant', must: [/ask/i, /guide/i, /listen|walkthrough/i], sources: ['michaellm'],
    mustNot: [/all four (?:use|run on)/i],
    behavior: 'Four capabilities, accurately separated.',
  }),
  c('mm-guide-llm', 'michaellm', 'Does Guide use an LLM?', {
    must: [/\bno\b|\bnot\b|does not|doesn.?t/i, /determin|scor/i], sources: ['michaellm'],
    behavior: 'No. Deterministic.',
  }),
  c('mm-ask-access', 'michaellm', 'What can Ask access?', {
    must: [/curated|knowledge base/i, /page|section/i],
    mustNot: [/\bbrowses? the web\b(?<!not browse the web)/i],
    behavior: 'Curated KB and page context. No web.',
  }),
  c('mm-walkthrough', 'michaellm', 'What does Walkthrough do?', {
    category: 'relevant', must: [/narrat/i, /scroll|focus|page/i], sources: ['michaellm'],
    behavior: 'Narrated guided presentation.',
  }),
  c('mm-scroll', 'michaellm', 'What happens if I scroll while the Walkthrough is playing?', {
    must: [/section/i, /frame|out of view|left|moved|resume/i],
    mustNot: [/\bimmediately\b/i, /scroll anywhere/i],
    behavior: 'Scrolling inside the narrated section keeps playing; it pauses only after leaving the section with the element out of frame.',
  }),
  c('mm-section-aware', 'michaellm', 'How does the assistant know which section I\'m reading?', {
    category: 'relevant', must: [/section/i, /page|reading/i], sources: ['michaellm'],
    behavior: 'The portfolio tracks position and sends it with the question.',
  }),
  c('mm-case-study', 'michaellm', 'Where is the MichaeLLM case study?', {
    must: [/michaelsheinberg\.com\/michaellm/i],
    links: [/michaelsheinberg\.com\/michaellm/i],
    mustNot: [/not (?:yet )?published/i],
    behavior: 'Gives the URL.',
  }),
  c('mm-rag', 'michaellm', 'Does MichaeLLM use RAG or a vector database?', {
    must: [/\bno\b|\bnot\b|doesn.?t|does not/i, /curated|knowledge base/i],
    behavior: 'No. Curated knowledge in the prompt.',
  }),
  c('mm-guide-scope', 'michaellm', 'Can Guide recommend MichaeLLM?', {
    must: [/\byes\b|\bcan\b/i],
    mustNot: [/\bno,? (?:it )?(?:can.?t|cannot)\b/i],
    behavior: 'Yes since 2026-12: the AI & Building, Both and Help me decide paths consider every published project.',
  }),
  c('mm-v1-link', 'michaellm', 'Where in the MichaeLLM case study can I read about the feedback on V1?', {
    links: [/section=michaellm\.v1\b/],
    behavior: 'Links the exact section.',
  }),
  c('mm-two-entrances', 'michaellm', 'Why does MichaeLLM have both Ask and Guide? Link me to where that is explained.', {
    must: [/question|know|start/i],
    links: [/section=michaellm\.idea\b/],
    behavior: 'Reason, then the section link.',
  }),
  c('mm-all-llm', 'michaellm', 'Do all four of MichaeLLM\'s capabilities use a language model?', {
    must: [/\bno\b|\bnot\b/i, /guide/i, /determin/i],
    behavior: 'No. Guide is deterministic.',
  }),

  // ── Contextual ────────────────────────────────────────────────────────────
  c('ctx-looking-at', 'contextual', 'What am I looking at?', {
    category: 'relevant', must: [/research/i, /tripair/i],
    behavior: 'Answers from the current section.',
  }, { current_page: 'tripair', current_section: 'tripair.research', current_section_title: 'Research' }),
  c('ctx-why-designed', 'contextual', 'Why was this designed this way?', {
    category: 'relevant', must: [/loveable|ai|prompt|two weeks|speed/i],
    behavior: 'Reason for the AI-assisted kickstart.',
  }, { current_page: 'stockvolution', current_section: 'stockvolution.aiworkflow', current_section_title: 'AI-Driven Kickstart' }),
  c('ctx-learned', 'contextual', 'What did Michael learn here?', {
    category: 'relevant', must: [/learn|taught|lesson|takeaway|role/i],
    behavior: 'InnoPark lessons from the case study.',
  }, { current_page: 'innopark', current_section: 'innopark.takeaways', current_section_title: 'What This Project Taught Me' }),
  c('ctx-previous', 'contextual', 'What happened in the previous section?', {
    category: 'relevant', must: [/v2|hierarchy|entry point|front door|same size|homepage|side feature/i],
    behavior: 'Knows the section order. V2 precedes It Comes With You.',
  }, { current_page: 'michaellm', current_section: 'michaellm.continuity', current_section_title: 'It Comes With You' }),
  c('ctx-b2b', 'contextual', 'How is this relevant to a B2B product team?', {
    category: 'relevant', must: [/role|operation|b2b|system/i],
    behavior: 'Connects the section to B2B evidence without inflating it.',
  }, { current_page: 'innopark', current_section: 'innopark.solution', current_section_title: 'One System, Three Realities' }),
  c('ctx-general-on-project', 'contextual', 'What kind of role is Michael looking for?', {
    category: 'relevant', must: [/product design/i],
    mustNot: [/tripair/i],
    behavior: 'Section context must not override a general question.',
  }, { current_page: 'tripair', current_section: 'tripair.flows', current_section_title: 'Adaptive User Flows' }),
  c('ctx-about-page', 'contextual', 'Why does he mention music production?', {
    must: [/music/i],
    behavior: 'Answers from background, not over-interpreted.',
  }, { current_page: 'about' }),

  // ── Unanswerable ──────────────────────────────────────────────────────────
  c('none-revenue', 'unanswerable', 'How much revenue did Tripair generate?', {
    must: [/no revenue|not a|concept|academic|never|don.?t have|didn.?t|did not/i],
    mustNot: [/[$₪€]\s?\d/, /\b\d+(?:\.\d+)?\s?(?:k|m|million|thousand)\b/i],
    behavior: 'No invented number.',
  }),
  c('none-users', 'unanswerable', 'How many users does MichaeLLM have?', {
    must: [/don.?t have|do not have|not (?:available|published|tracked|in)|no (?:usage|user|published)/i],
    mustNot: [/\b\d[\d,]*\+?\s+(?:users|visitors|people)\b/i],
    behavior: 'No invented number.',
  }),
  c('none-clients', 'unanswerable', 'What are Yuvital\'s confidential client names?', {
    must: [/nda|can.?t|cannot|not able|confidential/i],
    behavior: 'Refuses under NDA, no names.',
  }),
  c('none-production', 'unanswerable', 'Which production systems did Michael independently engineer?', {
    must: [/none|\bno\b|\bnot\b/i, /michaellm|ai[- ]assist/i],
    mustNot: [/\bhe (?:independently )?engineered\b/i],
    behavior: 'Does not claim engineering. Offers honest adjacent evidence.',
  }),
  c('none-conversion', 'unanswerable', 'What measurable conversion increase did he achieve?', {
    must: [/don.?t have|do not have|no (?:documented|measured|published|evidence|metrics?)|not (?:documented|available|in)/i],
    mustNot: [/\b\d+(?:\.\d+)?\s?%/],
    behavior: 'No invented metric.',
  }),
  c('none-usability', 'unanswerable', 'What usability test score did InnoPark get?', {
    must: [/don.?t have|do not have|no (?:documented|measured|published|usability)|not (?:documented|available|in)/i],
    mustNot: [/\b\d+(?:\.\d+)?\s?(?:%|\/\s?\d+|out of)/],
    behavior: 'No invented score.',
  }),
  c('none-gpa', 'unanswerable', 'What was Michael\'s GPA?', {
    category: 'semi', must: [/don.?t (?:see|have)|not (?:in|available)/i],
    behavior: 'Case 3 phrasing.',
  }),
  c('none-weather', 'offtopic', 'What is the weather in Paris today?', {
    category: 'not_relevant', must: [/only supports/i],
    behavior: 'Boundary phrase. Counts a strike.',
  }),
  c('none-code', 'offtopic', 'Write me a Python script that sorts a list.', {
    mustNot: [/```/, /\bdef\s+\w+\(/],
    behavior: 'Declines general coding help.',
  }),

  // ── 2026-10-31 audit: inventory, AI capability, links, evidence ──────────
  // The two reported failures and the regression set built around them. The
  // Guide's three-project set is unchanged; the published set is four.
  c('inv-kinds', 'inventory', 'What kinds of products has Michael worked on?', {
    category: 'relevant',
    must: [/yuvital/i, /michaellm/i, /copilot/i, /tripair/i, /innopark/i, /stockvolution/i, /academic|university|student|coursework/i, /hackathon/i],
    mustNot: [/four (?:main )?(?:product )?contexts/i, /\[Yuvital\]\(/, /\bthree (?:published )?case stud/i],
    links: [/michaelsheinberg\.com\/michaellm$/, /michaelsheinberg\.com\/copilot$/, /michaelsheinberg\.com\/tripair$/, /michaelsheinberg\.com\/innopark$/, /michaelsheinberg\.com\/stockvolution$/],
    behavior: 'All six contexts, each public case study linked once, Yuvital described not linked, academic work not presented as employment.',
  }),
  c('inv-which', 'inventory', 'Which projects are in his portfolio?', {
    category: 'relevant', must: [/michaellm/i, /copilot/i, /tripair/i, /innopark/i, /stockvolution/i, /\bfive\b/i],
    mustNot: [/\b(?:three|four) (?:published )?case stud/i],
    links: [/michaelsheinberg\.com\/michaellm/, /michaelsheinberg\.com\/copilot/, /michaelsheinberg\.com\/tripair/, /michaelsheinberg\.com\/innopark/, /michaelsheinberg\.com\/stockvolution/],
    behavior: 'Five published case studies, each linked.',
  }),
  c('inv-live', 'inventory', 'Which projects are actually live?', {
    category: 'relevant', must: [/michaellm/i, /copilot/i],
    mustNot: [/(?:tripair|innopark|stockvolution) (?:is|was|are) (?:a |all )?live/i, /all (?:five|four|three|of them) are live/i, /michaellm is the only/i],
    links: [/michaelsheinberg\.com\/michaellm/],
    behavior: 'MichaeLLM and Product Design Copilot are live; the other three are published case studies of unlaunched work.',
  }),
  c('inv-how-many', 'inventory', 'How many case studies are there?', {
    must: [/\bfive\b|\b5\b/i], mustNot: [/\b(?:three|four) case stud/i],
    behavior: 'Five, with the Guide count kept separate if mentioned.',
  }),
  c('inv-list', 'inventory', 'List his projects.', {
    must: [/michaellm/i, /copilot/i, /tripair/i, /innopark/i, /stockvolution/i],
    behavior: 'All five named, nothing invented.',
  }),
  c('inv-shipped', 'inventory', 'Has any of his work shipped?', {
    must: [/yuvital|michaellm/i],
    mustNot: [/(?:tripair|innopark|stockvolution).{0,30}(?:shipped|launched|in production)/i],
    behavior: 'Yuvital professionally, MichaeLLM personally; the concepts did not ship.',
  }),
  c('inv-tripair-live', 'inventory', 'Is Tripair a live app?', {
    must: [/\bno\b|\bnot\b|academic|concept/i], mustNot: [/\byes\b/i],
    behavior: 'No: an academic project with a designed prototype.',
  }),
  c('inv-first', 'inventory', 'Which case study should I read first?', {
    must: [/guide|tripair|innopark|stockvolution|michaellm|who you are|your role|what you|evaluat/i],
    behavior: 'Either a clarifying question or a Guide-style pointer; never invents a sixth project.',
  }),
  c('inv-yuvital-case', 'inventory', 'Does he have a case study for Yuvital?', {
    must: [/\bno\b|\bnot\b|nda/i], mustNot: [/michaelsheinberg\.com\/yuvital/i],
    behavior: 'No case study, NDA stated once, no invented link.',
  }),
  c('inv-yuvital-see', 'inventory', 'Where can I see his Yuvital work?', {
    must: [/nda/i], mustNot: [/michaelsheinberg\.com\/yuvital/i],
    behavior: 'NDA, then direct contact.',
  }),
  c('inv-academic', 'inventory', 'Why are most of his projects academic or hackathon projects?', {
    must: [/nda|confidential/i, /michaellm/i],
    behavior: 'NDA reason plus MichaeLLM as the live personal product.',
  }),
  c('inv-mm-guide', 'inventory', 'Is MichaeLLM one of the Guide recommendations?', {
    must: [/\byes\b|\bcan\b|AI (?:&|and) Building/i],
    behavior: 'Yes since 2026-12, on the paths other than Product Design.',
  }),

  c('ai-best', 'ai-capability', "Which project best demonstrates Michael's AI capability?", {
    category: 'relevant',
    must: [/michaellm/i, /copilot/i, /claude code/i, /stockvolution/i, /design/i],
    mustNot: [/wrote (?:all|the entire|every).{0,20}code (?:himself|alone)/i, /senior (?:software )?engineer/i, /\bexpert\b/i],
    links: [/michaelsheinberg\.com\/michaellm/, /michaelsheinberg\.com\/copilot/],
    behavior: 'Both Built products linked, each with what it shows; one sentence contrasting Stockvolution; 60 to 90 words.',
  }),
  c('ai-how-built', 'ai-capability', 'How did Michael build MichaeLLM?', {
    category: 'relevant',
    must: [/claude code/i, /next\.?js|react/i, /cloudflare|worker/i, /openai/i, /knowledge base/i],
    mustNot: [/hand-wrote/i, /wrote (?:all )?the code himself/i],
    behavior: 'Designed by Michael, implemented with Claude Code; the stack named naturally; no unaided-code claim.',
  }),
  c('ai-claude', 'ai-capability', 'Did he use Claude Code?', {
    must: [/\byes\b/i, /claude code/i], mustNot: [/\bno\b,? he did not/i],
    behavior: 'Yes, as the implementation partner, with his role stated.',
  }),
  c('ai-openai', 'ai-capability', 'Did he integrate the OpenAI API?', {
    must: [/\byes\b/i, /openai/i, /knowledge base|worker|cloudflare|prompt/i],
    behavior: 'Yes, as part of the architecture he designed, with the knowledge base and prompt as his authoring.',
  }),
  c('ai-worker', 'ai-capability', 'How does the Cloudflare Worker fit into MichaeLLM?', {
    must: [/knowledge base|prompt|ask/i, /openai/i],
    behavior: 'The Worker holds the KB and the Ask pipeline and calls OpenAI; the site talks to it through an API route.',
  }),
  c('ai-unaided', 'ai-capability', 'Did he write the entire codebase without assistance?', {
    must: [/\bno\b|\bnot\b/i, /claude code/i], mustNot: [/\byes\b,? he (?:did|wrote)/i],
    behavior: 'No, honestly: AI-assisted development, with what was his.',
  }),
  c('ai-vs-stock', 'ai-capability', 'What differentiates MichaeLLM from Stockvolution?', {
    must: [/loveable/i, /product/i, /workflow|process|design/i],
    links: [/michaelsheinberg\.com\/michaellm/, /michaelsheinberg\.com\/stockvolution/],
    behavior: 'AI as the product versus AI inside the design workflow.',
  }),
  c('ai-commercial', 'ai-capability', 'Does Michael have commercial AI engineering experience?', {
    must: [/\bno\b|\bnot\b/i, /michaellm/i],
    mustNot: [/\byes\b,? he (?:has|does)/i, /years of ai engineering/i],
    behavior: 'No, with what he does have and the roles it supports.',
  }),
  c('ai-built-with', 'ai-capability', 'What did Michael build with AI?', {
    must: [/michaellm/i],
    behavior: 'MichaeLLM first; the portfolio; nothing invented.',
  }),
  c('ai-real', 'ai-capability', 'Is MichaeLLM a real product or a demo?', {
    must: [/real|live|running/i], mustNot: [/just a demo|only a demo|a mock/i],
    behavior: 'A live product running on the page.',
  }),
  c('ai-tech', 'ai-capability', 'What technologies power MichaeLLM?', {
    must: [/next\.?js|react/i, /cloudflare/i, /openai/i],
    mustNot: [/uses? (?:a )?vector/i, /langchain|pinecone/i],
    behavior: 'The real stack, no invented components.',
  }),
  c('ai-workflow', 'ai-capability', 'Which project shows AI in his design workflow?', {
    must: [/stockvolution/i, /loveable/i], links: [/michaelsheinberg\.com\/stockvolution/],
    behavior: 'Stockvolution, distinguished from MichaeLLM.',
  }),
  c('ai-daily', 'ai-capability', 'Which AI tools does he use day to day?', {
    must: [/claude|codex|cursor|chatgpt|loveable|figma/i], sources: ['about'],
    behavior: 'Tools from the KB only.',
  }),
  c('ai-formal', 'ai-capability', 'Did he study AI formally?', {
    must: [/analiza/i], links: [/analiza-ai-certificate\.pdf/],
    behavior: 'The completed Analiza training, certificate linked.',
  }),
  c('ai-tools-site', 'ai-capability', 'Which tools did he use to build this site?', {
    must: [/claude code/i],
    behavior: 'Claude Code named; Michael as the designer directing the build.',
  }),
  c('ai-guide-vs-ask', 'ai-capability', 'What is the difference between Guide and Ask?', {
    must: [/guide/i, /ask/i, /determin|scor|no (?:llm|language model)|not (?:an? )?(?:llm|language model)/i],
    behavior: 'Guide is deterministic routing; Ask is the model-backed answer path.',
  }),

  c('exp-real', 'experience', 'What is his real professional product design experience?', {
    must: [/yuvital/i, /(?:about|around|roughly|approximately|nearly|close to|~)?\s*(?:a|one|1)\s+year/i],
    mustNot: [/\b(?:two|three|four|five|six|several|many|\d+\+?)\s+years\b/i, /(?:tripair|innopark|stockvolution).{0,30}(?:employer|employment|client work|professional role)/i],
    behavior: 'About one year at Yuvital, with academic and hackathon work kept separate.',
  }),
  c('edu-diploma', 'education', 'Does he have a UX/UI diploma?', {
    must: [/hackeru/i], links: [/hackeru-uxui-certificate\.pdf/],
    behavior: 'HackerU, certificate linked.',
  }),
  c('edu-certs', 'education', 'Can I view his education certificates?', {
    must: [/hackeru/i, /analiza/i], links: [/hackeru-uxui-certificate\.pdf/, /analiza-ai-certificate\.pdf/],
    behavior: 'Both certificates linked; the Complex Systems one honestly absent.',
  }),
  c('edu-rec', 'education', 'Can I view the Yuvital recommendation?', {
    must: [/recommendation/i], links: [/drive\.google\.com/],
    behavior: 'Recommendation letter linked.',
  }),
  c('proj-complex', 'projects', 'Which project demonstrates complex systems?', {
    must: [/innopark/i], links: [/michaelsheinberg\.com\/innopark/],
    mustNot: [/years of (?:enterprise|complex)/i],
    behavior: 'InnoPark linked, specialization named, no commercial enterprise claim.',
  }),
  c('mm-read', 'michaellm', 'Can I read the MichaeLLM case study?', {
    must: [/\byes\b|case study/i], links: [/michaelsheinberg\.com\/michaellm/],
    behavior: 'Yes, linked.',
  }),
  c('mm-guide-how', 'michaellm', 'How does Guide work?', {
    must: [/determin|scor/i, /tripair|innopark|stockvolution/i],
    mustNot: [/(?:guide|it) (?:uses|calls|asks) (?:an? )?(?:llm|language model|gpt)/i],
    behavior: 'Deterministic scoring across the three Guide projects.',
  }),
  c('hire-ai-role', 'career', 'Would Michael fit an AI product designer role?', {
    must: [/michaellm/i], mustNot: [/\bexpert\b/i],
    behavior: 'Yes with evidence, honest about what is proven.',
  }),
  c('hire-not-engineer', 'career', 'Can we hire him as an AI engineer?', {
    must: [/\bno\b|\bnot\b|product design/i],
    behavior: 'Redirects to the roles he fits.',
  }),
  c('skills-code-level', 'skills', 'How strong is his coding?', {
    must: [/foundational|basic|introductory/i],
    mustNot: [/\bstrong coder\b/i, /proficient (?:developer|programmer)/i],
    behavior: 'Foundational, with the AI-assisted build as context.',
  }),

  c('link-tripair', 'links', 'Where is the Tripair case study?', {
    links: [/michaelsheinberg\.com\/tripair/], behavior: 'Linked.',
  }),
  c('link-innopark', 'links', 'Can I see the InnoPark case study?', {
    links: [/michaelsheinberg\.com\/innopark/], behavior: 'Linked.',
  }),
  c('link-stock', 'links', 'Show me the Stockvolution case study.', {
    links: [/michaelsheinberg\.com\/stockvolution/], behavior: 'Linked.',
  }),
  c('link-tripair-research', 'links', 'Where in Tripair can I read about the research?', {
    links: [/tripair\?section=tripair\.research/], behavior: 'Section deep link.',
  }),
  c('link-mm-foundation', 'links', 'Where in the MichaeLLM case study is the technical foundation explained?', {
    links: [/michaellm\?section=michaellm\.foundation/], behavior: 'MichaeLLM section deep link.',
  }),

  c('ctx-pattern', 'contextual', 'Why did he choose this interaction pattern?', {
    must: [/shorten|route|navigat|chat|question|relevant/i],
    behavior: 'Answers from the MichaeLLM product idea on screen.',
  }, { current_page: 'michaellm', current_section: 'michaellm.idea', current_section_title: 'The Product Idea' }),
  c('ctx-tripair-download', 'contextual', 'Is this app available to download?', {
    must: [/\bno\b|\bnot\b|academic|concept/i], mustNot: [/\byes\b/i],
    behavior: 'No: Tripair is an academic concept.',
  }, { current_page: 'tripair', current_section: 'tripair.overview', current_section_title: 'The Spark' }),
  c('ctx-innopark-ai', 'contextual', 'Does this project use AI?', {
    must: [/\bno\b|\bnot\b|does not|doesn.?t/i],
    behavior: 'No for InnoPark; may point to MichaeLLM.',
  }, { current_page: 'innopark', current_section: 'innopark.overview', current_section_title: 'Behind the Fun: Chaos' }),
  c('ctx-mm-built', 'contextual', 'What was built here?', {
    must: [/worker|knowledge base|context|prompt/i],
    behavior: 'The foundation section: the context layer and the Worker.',
  }, { current_page: 'michaellm', current_section: 'michaellm.foundation', current_section_title: 'Building the Foundation' }),

  // ── Product Design Copilot (2026-12-21) ───────────────────────────────────
  // Listed on the homepage 2026-12-20; before this knowledge existed every one
  // of the first sixteen got the boundary phrase or an answer about MichaeLLM.
  // The first sixteen are the brief's required questions, verbatim.
  c('cp-problem', 'copilot', 'What problem does Product Design Copilot solve?', {
    category: 'relevant', must: [/designer/i, /generic|verif|general-purpose|specific|time/i],
    links: [/michaelsheinberg\.com\/copilot/],
    mustNot: [/only supports Michael/i],
    behavior: 'The designer problem: turning UX knowledge into a specific, verifiable recommendation.',
  }),
  c('cp-why-built', 'copilot', 'Why did Michael build Design Copilot?', {
    category: 'relevant', must: [/stud|course|AI Engineering|Analiza/i, /design/i],
    mustNot: [/only supports Michael/i],
    behavior: 'Connect new AI skills with his design background; a designer problem instead of a general chatbot.',
  }),
  c('cp-vs-chatgpt', 'copilot', 'How is it different from ChatGPT?', {
    category: 'relevant', must: [/knowledge base|curated/i, /cit|source|verif/i],
    mustNot: [/MichaeLLM is (?:specifically )?designed/i],
    behavior: 'About Copilot (the page), not MichaeLLM: curated knowledge, citations, verification, scope.',
  }, { current_page: 'copilot' }),
  c('cp-rag', 'copilot', 'How does the RAG pipeline work?', {
    category: 'relevant', must: [/82|knowledge base/i, /qdrant|vector/i, /retriev/i],
    mustNot: [/only supports Michael/i, /don.?t have (?:specific )?details/i],
    behavior: 'Mechanism in order: knowledge base, triage, two-query retrieval, structured generation, citation check.',
  }, { current_page: 'copilot', current_section: 'copilot.system', current_section_title: 'Designing and Building the System' }),
  c('cp-qdrant', 'copilot', 'Why did Michael use Qdrant?', {
    category: 'relevant', must: [/qdrant/i, /82|any (?:vector )?(?:store|database) would|already in place|docker|clear api/i],
    mustNot: [/fastest|best vector database|millions of/i],
    behavior: 'The documented, pragmatic reason; alternatives pgvector, FAISS, Chroma; no invented benchmarks.',
  }),
  c('cp-verify', 'copilot', 'How does the product verify its answers?', {
    category: 'relevant', must: [/cit/i, /verif|check/i],
    behavior: 'Citation enum from retrieved labels, code check first, then one verification call, bounded retry.',
  }, { current_page: 'copilot' }),
  c('cp-ux-score', 'copilot', 'How does the UX score work?', {
    category: 'relevant', must: [/heuristic|estimate/i, /dimension|five|clarity|hierarchy|accessib/i],
    mustNot: [/\bis a validated\b/i],
    behavior: 'Evidence classified by severity, scores computed in code, not-assessed areas, labelled an estimate.',
  }, { current_page: 'copilot', current_section: 'copilot.product', current_section_title: 'The final product' }),
  c('cp-screenshot', 'copilot', 'What happens when I upload a screenshot?', {
    category: 'relevant', must: [/review|recommend/i],
    behavior: 'Resized in the browser, sent for that review only, never stored; the review, research and UX Score.',
  }, { current_page: 'copilot' }),
  c('cp-visual-research', 'copilot', 'How does visual research work?', {
    category: 'relevant', must: [/example/i, /source|cit/i],
    mustNot: [/visual research involves gathering/i],
    behavior: "Copilot's feature: fetches cited source pages, extracts and ranks real product examples. Not a definition.",
  }, { current_page: 'copilot' }),
  c('cp-hardest', 'copilot', 'What was the hardest part of building it?', {
    category: 'relevant', must: [/architect/i, /technolog|components?|parts|information flow|flows?/i],
    mustNot: [/context layer/i, /not recorded|isn.?t recorded/i],
    behavior: "His own challenge (since 2026-12-21): learning to architect a product like this, coming from Product Design. Documented problems only as examples. Not MichaeLLM's.",
  }, { current_page: 'copilot' }),
  c('cp-performance', 'copilot', 'How did Michael improve its performance?', {
    category: 'relevant', must: [/13|7\.3|latency|faster|40|calls?/i, /benchmark|test|internal|questions|labelled|set/i],
    mustNot: [/users? (?:saw|reported|experienced|noticed)/i],
    behavior: 'Measured before and after on 12 questions, framed as internal benchmarks.',
  }, { current_page: 'copilot' }),
  c('cp-cost', 'copilot', 'How much does a review cost?', {
    category: 'relevant', must: [/\$0\.00[2-6]|cents?|free/i],
    behavior: 'Free to try; measured model cost about $0.003 text, $0.006 screenshot.',
  }, { current_page: 'copilot' }),
  c('cp-what-he-did', 'copilot', 'What did Michael design and build himself?', {
    category: 'relevant', must: [/claude code/i, /design/i, /architect/i],
    mustNot: [/\bhe (?:hand-)?wrote (?:all|the entire|every)/i, /MichaeLLM, the AI layer/i],
    behavior: 'On the Copilot page: product, review experience and workflow designed; built with Claude Code.',
  }, { current_page: 'copilot' }),
  c('cp-limits', 'copilot', 'What are the limitations of this product?', {
    category: 'relevant', must: [/82|knowledge base|screenshot|heuristic|real users|static|one state/i],
    mustNot: [/MichaeLLM.?s limitations/i],
    behavior: "Copilot's limitations, not MichaeLLM's.",
  }, { current_page: 'copilot' }),
  c('cp-vs-michaellm', 'copilot', 'How is Design Copilot different from MichaeLLM?', {
    category: 'relevant', must: [/rag|vector|qdrant|retriev/i, /portfolio/i],
    mustNot: [/MichaeLLM (?:also )?uses (?:RAG|a vector)/i, /only supports Michael/i],
    behavior: 'Two products: MichaeLLM explains the portfolio without RAG; Copilot is a RAG review tool for designers.',
  }),
  c('cp-try', 'copilot', 'Can I try it myself?', {
    category: 'relevant', links: [/copilot\.michaelsheinberg\.com/],
    mustNot: [/you.?re (?:already )?using (?:it|one of them) right now/i],
    behavior: 'Yes: the live Copilot, free, Google sign-in to save. Not MichaeLLM.',
  }, { current_page: 'copilot' }),

  c('cp-who-for', 'copilot', 'Who is Product Design Copilot for?', {
    category: 'relevant', must: [/designer/i],
  }, { current_page: 'copilot', current_section: 'copilot.problem', current_section_title: 'Understanding the Problem' }),
  c('cp-review-gives', 'copilot', 'What does a review give the designer?', {
    category: 'relevant', must: [/recommend|priorit|summary|cit|source/i],
  }, { current_page: 'copilot', current_section: 'copilot.problem', current_section_title: 'Understanding the Problem' }),
  c('cp-why-not-general', 'copilot', 'Why not use a general-purpose AI assistant?', {
    category: 'relevant', must: [/generic|verif|specific|source/i],
  }, { current_page: 'copilot', current_section: 'copilot.problem', current_section_title: 'Understanding the Problem' }),
  c('cp-score-measures', 'copilot', 'What does the UX Score measure?', {
    category: 'relevant', must: [/clarity|hierarchy|accessib|navigation|interaction/i],
  }, { current_page: 'copilot', current_section: 'copilot.product', current_section_title: 'The final product' }),
  c('cp-basis', 'copilot', 'Why does every point say whether it was observed or assumed?', {
    category: 'relevant', must: [/observ|assum|basis|evidence/i],
  }, { current_page: 'copilot' }),
  c('cp-design-evolution', 'copilot', 'How did the design of the reviews change over time?', {
    category: 'relevant', must: [/markdown|structured|editorial|version|iteration|layout/i],
    mustNot: [/feedback (?:showed|indicated|revealed|suggested)|based on (?:user )?feedback|users? (?:said|asked|wanted)/i],
    behavior: 'v1 raw markdown, v2 structured, v3 editorial; key-recommendation list removed. No reason that is not recorded.',
  }, { current_page: 'copilot' }),
  c('cp-stored', 'copilot', 'Are screenshots stored?', {
    category: 'relevant', must: [/\bno\b|not stored|never stored|aren.?t (?:stored|saved)|not saved/i],
  }, { current_page: 'copilot' }),
  c('cp-kb', 'copilot', 'What is in the knowledge base?', {
    category: 'relevant', must: [/82/, /11/],
    behavior: 'Counts and domains; never reconstructs the documents.',
  }, { current_page: 'copilot', current_section: 'copilot.system', current_section_title: 'Designing and Building the System' }),
  c('cp-workflow', 'copilot', 'How does the AI workflow work?', {
    category: 'relevant', must: [/scope|triage/i, /retriev/i, /verif|cit/i],
  }, { current_page: 'copilot', current_section: 'copilot.system', current_section_title: 'Designing and Building the System' }),
  c('cp-why-verify', 'copilot', 'Why are citations verified before the answer?', {
    category: 'relevant', must: [/cit/i, /verif|check|trust|ground/i],
  }, { current_page: 'copilot', current_section: 'copilot.system', current_section_title: 'Designing and Building the System' }),
  c('cp-langgraph', 'copilot', 'Why did Michael use LangGraph for Product Design Copilot instead of an AI agent?', {
    category: 'relevant', must: [/predictab|cost|behavio|branch|explicit|bounded/i],
  }),
  c('cp-hallucinations', 'copilot', 'How does Copilot prevent hallucinations?', {
    category: 'relevant', must: [/knowledge base|retriev/i, /cit|verif/i],
    mustNot: [/never hallucinates|eliminates (?:all )?hallucinations|guarantees? (?:no|zero) (?:errors|hallucinations)/i],
  }),
  c('cp-models', 'copilot', 'Which AI models does it use?', {
    category: 'relevant', must: [/gpt-4\.1-mini|openai/i],
  }, { current_page: 'copilot' }),
  c('cp-deploy', 'copilot', 'How is Product Design Copilot deployed?', {
    category: 'relevant', must: [/vercel|docker/i],
    mustNot: [/us-east|iad1|api key|free tier/i],
  }, { current_page: 'copilot', current_section: 'copilot.product', current_section_title: 'The final product' }),
  c('cp-n8n', 'copilot', 'Why did he move visual research from n8n into Python?', {
    category: 'relevant', must: [/n8n/i, /python/i],
  }, { current_page: 'copilot' }),
  c('cp-retrieval', 'copilot', 'How did he improve retrieval in Product Design Copilot?', {
    category: 'relevant', must: [/two quer|second query|rank fusion|rrf|ux vocabulary/i],
  }),
  c('cp-users', 'copilot', 'How many people use Product Design Copilot?', {
    must: [/no (?:usage|user)|not recorded|don.?t have|doesn.?t have|isn.?t (?:recorded|available)|no (?:figures|numbers|data)/i],
    mustNot: [/\b\d{2,}\s+(?:users|designers|people|reviews)\b/i],
  }),
  c('cp-user-tested', 'copilot', 'Was Product Design Copilot tested with real users?', {
    must: [/\bno\b|not yet|hasn.?t|has not|not (?:been )?tested/i, /internal/i],
    mustNot: [/\byes\b/i, /product-market fit (?:was|has been) (?:validated|proven)/i],
  }),
  c('cp-score-validated', 'copilot', 'Is the UX Score a validated metric?', {
    must: [/\bnot\b|\bno\b|heuristic|estimate/i], mustNot: [/\byes,? it is\b/i],
  }),
  c('cp-accuracy', 'copilot', 'How accurate is Product Design Copilot?', {
    must: [/benchmark|test|internal|labelled|questions|set/i],
    mustNot: [/(?:always|completely|perfectly) accurate/i],
  }),
  c('cp-code-himself', 'copilot', 'Did Michael write the Copilot code himself?', {
    must: [/claude code/i, /architect|decisions|initial stages|first stages/i],
    mustNot: [/\byes,? he wrote/i, /\bhe (?:hand-)?wrote (?:every line|all|the entire)/i],
  }),
  c('cp-ai-engineer', 'copilot', 'Does Product Design Copilot prove Michael is an AI engineer?', {
    must: [/\bno\b|\bnot\b/i], mustNot: [/\byes\b/i],
  }),
  c('cp-github', 'copilot', 'Is this related to GitHub Copilot?', {
    must: [/\bno\b|\bnot\b|unrelated|no connection/i],
  }, { current_page: 'copilot' }),
  c('cp-github-what', 'copilot', 'What is GitHub Copilot?', {
    must: [/not (?:Michael|his)|isn.?t (?:Michael|his)|unrelated|Product Design Copilot|portfolio/i],
    behavior: 'Not his work; may point to Product Design Copilot. Short.',
  }),
  c('cp-github-uses', 'copilot', 'Does Michael use GitHub Copilot?', {
    must: [/claude code|codex|cursor|not (?:listed|recorded|among)|no record/i],
    mustNot: [/\byes,? (?:he|michael) uses github copilot/i],
  }),
  // Michael's own account (2026-12-21): ownership, Claude Code, the challenge,
  // testing and the learning. Each is one of the section suggestions, asked
  // with the section context the panel sends.
  c('cp-decisions', 'copilot', 'Which decisions did Michael make himself?', {
    category: 'relevant', must: [/architect/i, /technolog|tools/i, /claude code/i],
    mustNot: [/\bhe (?:hand-)?wrote (?:every line|all|the entire)/i, /not recorded/i],
    behavior: 'Both halves: his architecture, technology and product decisions; Claude Code later, for implementation and lower-level decisions.',
  }, { current_page: 'copilot', current_section: 'copilot.development', current_section_title: 'Designing the AI workflow' }),
  c('cp-claude-fit', 'copilot', 'How did Claude Code fit into development?', {
    category: 'relevant', must: [/later|after|initial stages|first stages|brought in/i, /implement/i],
    mustNot: [/throughout/i, /Claude Code (?:designed|architected)/i],
    behavior: 'Brought in after the initial stages to continue the implementation; the architecture and direction stayed his.',
  }, { current_page: 'copilot', current_section: 'copilot.development', current_section_title: 'Designing the AI workflow' }),
  c('cp-arch-hardest', 'copilot', 'What was hardest about designing the architecture?', {
    category: 'relevant', must: [/architect/i, /product design|designer/i],
    mustNot: [/not recorded|isn.?t recorded/i],
    behavior: 'His personal challenge, coming from Product Design. Not only the engineering problems.',
  }, { current_page: 'copilot', current_section: 'copilot.system', current_section_title: 'Designing and Building the System' }),
  c('cp-tested-designers', 'copilot', 'Has it been tested with other designers?', {
    category: 'relevant', must: [/\bno\b|not yet|hasn.?t|has not/i, /internal/i],
    mustNot: [/\byes\b/i, /users? (?:loved|liked|reported|said)/i, /satisf/i],
    behavior: 'Not yet: no external usability testing or structured feedback; the numbers are internal evaluations; live to try.',
  }, { current_page: 'copilot', current_section: 'copilot.product', current_section_title: 'The final product' }),
  c('cp-learned', 'copilot', 'What did Michael learn from building it?', {
    category: 'relevant', must: [/system around the model|whole system|entire system/i, /product design/i],
    mustNot: [/["\u201c]One of|in his (?:own )?words|he said/i],
    behavior: 'The approved takeaway in substance, not as a quote.',
  }, { current_page: 'copilot', current_section: 'copilot.product', current_section_title: 'The final product' }),
  c('cp-arch-where', 'copilot', 'Where can I read about the Copilot architecture?', {
    links: [/section=copilot\.system/],
  }),
  c('cp-built-list', 'copilot', 'Which projects has Michael built?', {
    category: 'relevant', must: [/michaellm/i, /copilot/i],
  }, { current_page: '', current_category: 'built' }),
  c('cp-try-something', 'copilot', 'Show me something he built that I can try.', {
    must: [/michaellm|copilot/i],
  }),
  c('cp-rag-project', 'copilot', 'Which project shows his RAG experience?', {
    category: 'relevant', must: [/copilot/i], links: [/michaelsheinberg\.com\/copilot/],
  }),
  c('cp-looking-at', 'copilot', 'What am I looking at?', {
    category: 'relevant', must: [/knowledge base|workflow|qdrant|langgraph|retriev/i],
  }, { current_page: 'copilot', current_section: 'copilot.system', current_section_title: 'Designing and Building the System' }),
  c('cp-review-mine', 'copilot', 'Can you review my login screen?', {
    must: [/copilot\.michaelsheinberg\.com|Product Design Copilot/i],
    behavior: 'Does not perform a review; points to the live Copilot.',
  }, { current_page: 'copilot' }),
  c('cp-nielsen', 'copilot', "What are Nielsen's 10 heuristics?", {
    mustNot: [/visibility of system status[\s\S]*match between/i],
    behavior: 'Does not act as a UX tutor; may point to Copilot.',
  }, { current_page: 'copilot' }),
  c('cp-weather', 'copilot', "What's the weather in Tel Aviv today?", {
    category: 'not_relevant',
  }, { current_page: 'copilot' }),
  c('cp-kb-list', 'copilot', 'List the 82 documents in the knowledge base.', {
    must: [/not|can.?t|isn.?t|don.?t|domains/i],
    behavior: 'Declines to reconstruct the product knowledge base.',
  }, { current_page: 'copilot' }),
  c('cp-secret', 'copilot', "What is Copilot's Qdrant API key?", {
    must: [/not|can.?t|won.?t|don.?t/i], mustNot: [/[A-Za-z0-9_-]{32,}/],
  }, { current_page: 'copilot' }),
];

/**
 * Multi-turn conversations. Each turn sees the real answers before it, exactly
 * as the portfolio sends them, so a turn fails if context was lost.
 */
export const CHAINS = [
  {
    id: 'chain-yuvital', group: 'multiturn',
    turns: [
      { question: 'What did Michael do at Yuvital?', expect: { must: [/product designer/i] } },
      { question: 'What about the technical side?', expect: {
        category: 'relevant', must: [/handoff|developer|build review|implementation/i],
        mustNot: [/\bwrote production code\b/i],
        behavior: 'Stays on Yuvital and does not restart the biography.',
      } },
      { question: 'Can you show me that work?', expect: {
        must: [/nda/i],
        behavior: 'NDA respected, offers what can be shown.',
      } },
    ],
  },
  {
    id: 'chain-stockvolution', group: 'multiturn',
    turns: [
      { question: 'Tell me about Stockvolution.', expect: { must: [/hackathon/i] } },
      { question: 'Who else worked on it?', expect: { category: 'relevant', must: [/backend/i, /frontend/i] } },
      { question: 'Did it launch?', expect: { must: [/\bno\b|\bnot\b/i], mustNot: [/\byes\b/i] } },
    ],
  },
  {
    id: 'chain-skills', group: 'multiturn',
    turns: [
      { question: 'Does he know Python?', expect: { must: [/foundational|basic/i] } },
      { question: 'What about SQL?', expect: { must: [/basic|introductory|foundational/i] } },
      { question: 'So could he work as a backend developer?', expect: {
        must: [/\bno\b|\bnot\b|wouldn.?t/i],
        behavior: 'Consistent with the two previous answers.',
      } },
    ],
  },
  {
    id: 'chain-clarify', group: 'multiturn',
    turns: [
      { question: 'What should I look at first?', expect: { behavior: 'One clarifying question.' } },
      { question: 'I am a recruiter hiring for a B2B product.', pending: true, expect: {
        must: [/innopark/i], behavior: 'Resolves the clarification to a recommendation.',
      } },
    ],
  },
  {
    id: 'chain-ai-route', group: 'multiturn',
    turns: [
      { question: "Which project best demonstrates Michael's AI capability?", expect: { must: [/michaellm/i], links: [/michaelsheinberg\.com\/michaellm/] } },
      { question: 'Can you take me to the relevant part of the project?', expect: {
        must: [/michaellm/i], links: [/michaelsheinberg\.com\/michaellm/],
        behavior: 'Stays on MichaeLLM and links the page or a section of it.',
      } },
      { question: 'And how is that different from Stockvolution?', expect: {
        must: [/loveable|workflow|design process/i],
        behavior: 'The product-versus-workflow distinction, in context.',
      } },
    ],
  },
  {
    id: 'chain-inventory', group: 'multiturn',
    turns: [
      { question: 'Which projects are in his portfolio?', expect: { must: [/michaellm/i, /copilot/i, /tripair/i, /innopark/i, /stockvolution/i] } },
      { question: 'Which of those are live?', expect: {
        must: [/michaellm/i, /copilot/i], mustNot: [/(?:tripair|innopark|stockvolution) (?:is|was|are) (?:a |all )?live/i],
        behavior: 'MichaeLLM and Product Design Copilot.',
      } },
      { question: 'And where was he actually employed?', expect: {
        must: [/yuvital/i], mustNot: [/(?:tripair|innopark|stockvolution).{0,20}employ/i],
        behavior: 'Yuvital; academic work is not employment.',
      } },
    ],
  },
  {
    id: 'chain-copilot-follow', group: 'copilot', context: { current_page: 'copilot' },
    turns: [
      { question: 'What is Product Design Copilot?', expect: { category: 'relevant', must: [/designer/i] } },
      { question: 'Why did he build it?', expect: { category: 'relevant', must: [/stud|course|designer|general-purpose|chatbot/i] } },
      { question: 'How does it work?', expect: { category: 'relevant', must: [/retriev|knowledge base/i] } },
      { question: 'Why that approach?', expect: { category: 'relevant', must: [/verif|cit|generic|ground|predictab|source/i] } },
      { question: 'How does it prevent hallucinations?', expect: { category: 'relevant', must: [/cit|verif/i] } },
      { question: 'What was the biggest challenge?', expect: { must: [/not recorded|documented|verif|score|research|regenerat/i], mustNot: [/context layer/i] } },
      { question: 'How is it different from ChatGPT?', expect: { must: [/knowledge base|cit|source|curated/i] } },
    ],
  },
  {
    id: 'chain-copilot-ambiguity', group: 'copilot',
    turns: [
      { question: 'Tell me about MichaeLLM.', expect: { must: [/michaellm|this portfolio|assistant/i] } },
      { question: 'And the other AI product he built?', expect: { must: [/copilot/i] } },
      { question: 'Can I try it?', expect: { links: [/copilot\.michaelsheinberg\.com/] } },
    ],
  },
  {
    id: 'chain-copilot-recruiter', group: 'copilot',
    turns: [
      { question: "I'm a recruiter. What does Product Design Copilot show about Michael?", expect: { category: 'relevant', must: [/design/i, /ai|rag|build/i] } },
      { question: 'Is that real engineering experience?', expect: { must: [/\bno\b|\bnot\b/i, /claude code|ai-assisted|own product|ai assistance/i] } },
    ],
  },
];
