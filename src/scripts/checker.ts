import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type CategoryKey = 'content' | 'mandatory' | 'grammar' | 'keywords' | 'ai' | 'quantified';

type CategoryResult = {
	key: CategoryKey;
	label: string;
	weight: number;
	score: number;
	wins: string[];
	issues: string[];
};

type AnalysisResult = {
	score: number;
	band: string;
	bandClass: string;
	summary: string;
	model?: string;
	modelType?: 'llm' | 'local';
	categories: CategoryResult[];
	matchedKeywords: string[];
	missingKeywords: string[];
	actions: string[];
	report: string;
	metrics: {
		matched: number;
		missing: number;
		bullets: number;
		quantifiedBullets: number;
		words: number;
	};
};

type PositionedText = {
	str: string;
	x: number;
	y: number;
	width: number;
	height: number;
};

type PdfParseResult = {
	text: string;
	pageCount: number;
};

const scoringModelName = 'ATS-RC Local Heuristic Model v2.1 fallback';

const categoryWeights: Record<CategoryKey, number> = {
	content: 20,
	mandatory: 15,
	grammar: 15,
	keywords: 25,
	ai: 10,
	quantified: 15,
};

const stopWords = new Set([
	'a', 'about', 'above', 'across', 'after', 'again', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
	'be', 'because', 'been', 'being', 'by', 'can', 'could', 'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have',
	'he', 'her', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'job', 'more', 'most', 'must', 'not', 'of',
	'on', 'or', 'our', 'out', 'over', 'role', 'she', 'should', 'so', 'such', 'than', 'that', 'the', 'their', 'them',
	'then', 'there', 'these', 'they', 'this', 'to', 'up', 'us', 'was', 'we', 'were', 'what', 'when', 'where', 'which',
	'who', 'will', 'with', 'work', 'you', 'your',
]);

const skills = [
	'account management', 'agile', 'analytics', 'api', 'aws', 'azure', 'budgeting', 'business analysis',
	'change management', 'ci cd', 'cloud', 'communication', 'compliance', 'crm', 'css', 'customer success',
	'data analysis', 'data engineering', 'data visualization', 'docker', 'excel', 'figma', 'forecasting',
	'git', 'google analytics', 'html', 'java', 'javascript', 'kubernetes', 'leadership', 'machine learning',
	'market research', 'marketing automation', 'node js', 'operations', 'performance marketing', 'power bi',
	'product management', 'project management', 'python', 'react', 'reporting', 'risk management', 'sales',
	'salesforce', 'scrum', 'seo', 'sql', 'stakeholder management', 'strategy', 'tableau', 'typescript',
	'user research', 'vendor management', 'qiskit', 'pennylane', 'cirq', 'd-wave', 'qaoa', 'vqe',
	'quantum computing', 'quantum algorithms', 'quantum machine learning', 'optimization',
];

const nonRoleKeywordBlocklist = new Set([
	'apply',
	'benefits',
	'cambridge',
	'candidate',
	'college',
	'company',
	'equal',
	'employer',
	'hybrid',
	'london',
	'office',
	'onsite',
	'opportunity',
	'remote',
	'salary',
	'school',
	'university',
]);

const actionVerbs = [
	'accelerated', 'achieved', 'analyzed', 'architected', 'automated', 'built', 'coached', 'created', 'cut',
	'delivered', 'designed', 'developed', 'drove', 'enabled', 'expanded', 'improved', 'increased', 'launched',
	'led', 'managed', 'migrated', 'optimized', 'owned', 'reduced', 'scaled', 'shipped', 'streamlined',
];

const weakPhrases = [
	'responsible for', 'helped with', 'worked on', 'various tasks', 'hard worker', 'team player', 'detail oriented',
	'go getter', 'self starter', 'fast paced environment', 'results driven',
];

const aiTonePhrases = [
	'leveraged cutting edge', 'dynamic professional', 'proven track record', 'passionate about', 'results oriented',
	'adept at', 'utilized innovative', 'synergy', 'in today', 'realm of', 'robust solution',
];

const commonTypos = [
	'acheived', 'accomodate', 'adress', 'analayzed', 'beleive', 'collaberated', 'commited', 'definately',
	'enviroment', 'experiance', 'goverment', 'improvment', 'maintainance', 'managment', 'occured', 'recieve',
	'responsiblity', 'succesful', 'teh', 'untill',
];

const demoResume = `Alex Morgan
alex.morgan@example.com | 312-555-0198 | linkedin.com/in/alexmorgan | Chicago, IL

Professional Summary
Product analyst with 5 years of experience improving SaaS activation, retention, and revenue reporting for B2B teams.

Experience
Senior Product Analyst, Northstar Cloud
- Increased trial-to-paid conversion by 18% by building SQL funnel dashboards and weekly experiment reviews for product and sales leaders.
- Reduced onboarding drop-off by 24% after analyzing customer behavior, interviewing 14 users, and prioritizing three self-serve workflow fixes.
- Built Tableau reporting used by 35 stakeholders across product, marketing, and customer success.
- Partnered with engineering to launch two pricing experiments that added $420K in annual recurring revenue.

Product Analyst, BrightDesk
- Automated executive reporting in Python and SQL, cutting monthly reporting time from 12 hours to 3 hours.
- Created segmentation model for 48K accounts to identify expansion opportunities for customer success managers.

Skills
SQL, Python, Tableau, Product Analytics, Experimentation, Stakeholder Management, SaaS, Customer Success

Education
B.S. Business Analytics, University of Illinois`;

const demoJob = `Senior Product Analyst

We are hiring a Senior Product Analyst to support a B2B SaaS growth team. The role requires SQL, Python, Tableau, product analytics, funnel analysis, experimentation, stakeholder management, and clear executive reporting. You will partner with product managers, engineering, marketing, and customer success to improve activation, retention, pricing, and revenue metrics. Experience with SaaS, A/B testing, dashboards, and customer segmentation is required.`;

const $ = <T extends HTMLElement>(selector: string, root: ParentNode = document): T => {
	const element = root.querySelector<T>(selector);
	if (!element) {
		throw new Error(`Missing element: ${selector}`);
	}
	return element;
};

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value));

const normalize = (text: string) =>
	text
		.toLowerCase()
		.replace(/c\+\+/g, 'cpp')
		.replace(/c#/g, 'csharp')
		.replace(/[^a-z0-9$%]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const tokenize = (text: string) => normalize(text).split(' ').filter((word) => word.length > 1 && !stopWords.has(word));

const stemToken = (token: string) => {
	if (token.length <= 4) return token;
	return token
		.replace(/(ization|isations|ations|ments)$/i, '')
		.replace(/(ingly|edly)$/i, '')
		.replace(/(ing|ers|ies|ied|ed|ly|es|s)$/i, '');
};

const getStemSet = (text: string) => new Set(tokenize(text).map(stemToken));

const countOccurrences = (haystack: string, needle: string) => {
	const normalizedHaystack = ` ${normalize(haystack)} `;
	const normalizedNeedle = normalize(needle);
	if (!normalizedNeedle) return 0;
	const pattern = ` ${normalizedNeedle} `;
	let count = 0;
	let index = normalizedHaystack.indexOf(pattern);
	while (index !== -1) {
		count += 1;
		index = normalizedHaystack.indexOf(pattern, index + pattern.length);
	}
	return count;
};

const containsTerm = (text: string, term: string) => countOccurrences(text, term) > 0;

const containsMeaningfulTerm = (text: string, term: string) => {
	if (containsTerm(text, term)) return true;
	const termTokens = tokenize(term).map(stemToken);
	if (!termTokens.length) return false;
	const stems = getStemSet(text);
	const matched = termTokens.filter((token) => stems.has(token)).length;
	return matched === termTokens.length || (termTokens.length >= 3 && matched / termTokens.length >= 0.75);
};

const getSentences = (text: string) => text.split(/[.!?]+/).map((sentence) => sentence.trim()).filter(Boolean);

const getLines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

const getBullets = (text: string) =>
	getLines(text).filter((line) => /^([-*]|\u2022|•|‣|▪|◦|\d+[.)])\s+/.test(line) || actionVerbs.some((verb) => normalize(line).startsWith(`${verb} `)));

const getEvidenceUnits = (text: string) => {
	const lines = getLines(text).filter((line) => countWords(line) >= 3);
	const sentenceUnits = getSentences(text).filter((sentence) => countWords(sentence) >= 5);
	return unique([...getBullets(text), ...sentenceUnits, ...lines]).slice(0, 160);
};

const countWords = (text: string) => normalize(text).split(' ').filter((word) => /[a-z0-9]/.test(word)).length;

const percent = (part: number, total: number) => (total === 0 ? 0 : (part / total) * 100);

const unique = (items: string[]) => Array.from(new Set(items.filter(Boolean)));

const topTerms = (text: string, limit = 18) => {
	const counts = new Map<string, number>();
	for (const token of tokenize(text)) {
		if (token.length < 4 || /^\d+$/.test(token)) continue;
		counts.set(token, (counts.get(token) ?? 0) + 1);
	}
	return [...counts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, limit)
		.map(([term]) => term);
};

const isLikelyRoleKeyword = (term: string, text: string) => {
	const normalizedTerm = normalize(term);
	if (!normalizedTerm || nonRoleKeywordBlocklist.has(normalizedTerm)) return false;
	if (skills.some((skill) => normalize(skill) === normalizedTerm)) return true;
	if (countOccurrences(text, normalizedTerm) >= 2) return true;

	const escapedTerm = normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const contextPattern = new RegExp(
		`\\b(?:required|requires|requirement|skills?|experience|proficiency|knowledge|responsibilities|ability|familiarity|expertise|tools?)\\b[^.\\n]{0,120}\\b${escapedTerm}\\b`,
		'i',
	);
	return contextPattern.test(text);
};

const extractKeywords = (jdText: string) => {
	const jdSkillMatches = skills.filter((skill) => containsMeaningfulTerm(jdText, skill));
	const frequentTerms = topTerms(jdText, 26).filter((term) => isLikelyRoleKeyword(term, jdText));
	return unique([...jdSkillMatches, ...frequentTerms]).slice(0, 32);
};

const parsePdfPageText = (items: PositionedText[]) => {
	const rows: Array<{ y: number; height: number; items: PositionedText[]; text?: string; xStart?: number; xEnd?: number }> = [];
	const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);

	for (const item of sorted) {
		const tolerance = Math.max(2.5, item.height * 0.45);
		const row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
		if (row) {
			row.items.push(item);
			row.y = (row.y * (row.items.length - 1) + item.y) / row.items.length;
			row.height = Math.max(row.height, item.height);
		} else {
			rows.push({ y: item.y, height: item.height, items: [item] });
		}
	}

	const parsedRows = rows
		.sort((a, b) => b.y - a.y)
		.map((row) => {
			const lineItems = row.items.sort((a, b) => a.x - b.x);
			let line = '';
			let previousEnd = Number.NEGATIVE_INFINITY;
			for (const item of lineItems) {
				const gap = item.x - previousEnd;
				const shouldAddSpace = line && gap > Math.max(2, row.height * 0.22);
				line += `${shouldAddSpace ? ' ' : ''}${item.str}`;
				previousEnd = Math.max(previousEnd, item.x + item.width);
			}
			return {
				...row,
				text: line.replace(/\s+/g, ' ').trim(),
				xStart: Math.min(...lineItems.map((item) => item.x)),
				xEnd: Math.max(...lineItems.map((item) => item.x + item.width)),
			};
		})
		.filter((row) => row.text);

	if (parsedRows.length < 8) {
		return parsedRows.map((row) => row.text).join('\n');
	}

	const xStarts = parsedRows.map((row) => row.xStart ?? 0).sort((a, b) => a - b);
	const minX = Math.min(...xStarts);
	const maxX = Math.max(...parsedRows.map((row) => row.xEnd ?? 0));
	const pageWidth = Math.max(1, maxX - minX);
	let largestGap = 0;
	let splitX = 0;

	for (let index = 1; index < xStarts.length; index += 1) {
		const gap = xStarts[index] - xStarts[index - 1];
		if (gap > largestGap) {
			largestGap = gap;
			splitX = (xStarts[index] + xStarts[index - 1]) / 2;
		}
	}

	const hasColumns =
		largestGap > pageWidth * 0.18 &&
		parsedRows.filter((row) => (row.xStart ?? 0) < splitX).length >= 5 &&
		parsedRows.filter((row) => (row.xStart ?? 0) >= splitX).length >= 5;

	if (!hasColumns) {
		return parsedRows.map((row) => row.text).join('\n');
	}

	const topY = Math.max(...parsedRows.map((row) => row.y));
	const bottomY = Math.min(...parsedRows.map((row) => row.y));
	const topBandCutoff = topY - (topY - bottomY) * 0.16;
	const headerRows = parsedRows.filter((row) => row.y >= topBandCutoff);
	const bodyRows = parsedRows.filter((row) => row.y < topBandCutoff);
	const leftRows = bodyRows.filter((row) => (row.xStart ?? 0) < splitX);
	const rightRows = bodyRows.filter((row) => (row.xStart ?? 0) >= splitX);

	return [headerRows, leftRows, rightRows]
		.flat()
		.map((row) => row.text)
		.filter(Boolean)
		.join('\n');
};

const extractPdfText = async (file: File): Promise<PdfParseResult> => {
	const data = new Uint8Array(await file.arrayBuffer());
	const loadingTask = getDocument({
		data,
		disableFontFace: true,
		useSystemFonts: true,
	});
	const pdf = await loadingTask.promise;
	const pageCount = pdf.numPages;
	const pages: string[] = [];

	try {
		for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
			const page = await pdf.getPage(pageNumber);
			const content = await page.getTextContent();
			const positionedItems = content.items
				.filter((item): item is typeof item & { str: string; transform: number[]; width?: number; height?: number } => 'str' in item && Boolean(item.str.trim()))
				.map((item) => ({
					str: item.str,
					x: item.transform[4] ?? 0,
					y: item.transform[5] ?? 0,
					width: item.width ?? 0,
					height: item.height ?? Math.abs(item.transform[3] ?? 10),
				}));
			const pageText = parsePdfPageText(positionedItems);
			if (pageText) pages.push(pageText);
			page.cleanup();
		}
	} finally {
		await loadingTask.destroy();
	}

	return {
		text: pages.join('\n\n'),
		pageCount,
	};
};

const stripRtf = (text: string) =>
	text
		.replace(/\\'[0-9a-f]{2}/gi, ' ')
		.replace(/\\[a-z]+-?\d* ?/gi, ' ')
		.replace(/[{}]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const readResumeFile = async (file: File): Promise<PdfParseResult> => {
	const fileName = file.name.toLowerCase();
	if (file.type === 'application/pdf' || fileName.endsWith('.pdf')) {
		return extractPdfText(file);
	}

	const rawText = await file.text();
	return {
		text: fileName.endsWith('.rtf') ? stripRtf(rawText) : rawText,
		pageCount: 1,
	};
};

const scoreMandatory = (resumeText: string): CategoryResult => {
	const lower = resumeText.toLowerCase();
	const hasEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(resumeText);
	const hasPhone = /(\+?\d[\d\s().-]{8,}\d)/.test(resumeText);
	const hasLink = /linkedin\.com|github\.com|portfolio|https?:\/\//i.test(resumeText);
	const sections = [
		['experience', /experience|employment|work history/i.test(lower)],
		['education', /education|degree|university|college|certification/i.test(lower)],
		['skills', /skills|tools|technologies|competencies/i.test(lower)],
		['summary', /summary|profile|objective/i.test(lower)],
	];
	const sectionHits = sections.filter(([, hit]) => hit).length;
	const score = clamp((hasEmail ? 18 : 0) + (hasPhone ? 18 : 0) + (hasLink ? 12 : 0) + sectionHits * 13);
	const issues = [
		!hasEmail ? 'Add a professional email address.' : '',
		!hasPhone ? 'Add a phone number in the header.' : '',
		!hasLink ? 'Add LinkedIn, GitHub, or portfolio link if relevant.' : '',
		sectionHits < 4 ? 'Use clear section headings for summary, experience, education, and skills.' : '',
	].filter(Boolean);
	const wins = [
		hasEmail ? 'Email detected.' : '',
		hasPhone ? 'Phone number detected.' : '',
		hasLink ? 'Professional link detected.' : '',
		sectionHits >= 3 ? 'Core resume sections are present.' : '',
	].filter(Boolean);
	return { key: 'mandatory', label: 'Mandatory Information', weight: categoryWeights.mandatory, score, wins, issues };
};

const scoreContent = (resumeText: string): CategoryResult => {
	const bullets = getBullets(resumeText);
	const words = countWords(resumeText);
	const bulletWordCounts = bullets.map((bullet) => countWords(bullet));
	const actionBulletCount = bullets.filter((bullet) => actionVerbs.some((verb) => normalize(bullet).startsWith(`${verb} `))).length;
	const weakCount = weakPhrases.reduce((count, phrase) => count + countOccurrences(resumeText, phrase), 0);
	const averageBulletWords = bulletWordCounts.length ? bulletWordCounts.reduce((sum, value) => sum + value, 0) / bulletWordCounts.length : 0;
	const personalPronouns = (normalize(resumeText).match(/\b(i|me|my|we|our)\b/g) ?? []).length;

	let score = 35;
	if (words >= 260 && words <= 850) score += 18;
	else if (words >= 180 && words <= 1000) score += 10;
	if (bullets.length >= 6) score += 16;
	else if (bullets.length >= 3) score += 8;
	score += clamp(percent(actionBulletCount, Math.max(bullets.length, 1)) * 0.2, 0, 20);
	if (averageBulletWords >= 8 && averageBulletWords <= 28) score += 8;
	if (weakCount === 0) score += 8;
	if (personalPronouns <= 1) score += 5;
	score = clamp(score - weakCount * 5 - Math.max(0, personalPronouns - 2) * 2);

	const issues = [
		words < 260 ? 'Resume is short; add relevant accomplishments and scope.' : '',
		words > 850 ? 'Resume is long; trim older or low-impact details.' : '',
		bullets.length < 6 ? 'Use more accomplishment bullets under experience.' : '',
		percent(actionBulletCount, Math.max(bullets.length, 1)) < 45 ? 'Start more bullets with action verbs.' : '',
		weakCount > 0 ? 'Replace generic phrases such as "responsible for" with outcomes.' : '',
	].filter(Boolean);
	const wins = [
		words >= 260 && words <= 850 ? 'Resume length is in a practical range.' : '',
		bullets.length >= 6 ? 'Enough bullet points for impact scanning.' : '',
		percent(actionBulletCount, Math.max(bullets.length, 1)) >= 45 ? 'Many bullets start with strong action verbs.' : '',
	].filter(Boolean);

	return { key: 'content', label: 'Content Quality', weight: categoryWeights.content, score, wins, issues };
};

const scoreGrammar = (resumeText: string): CategoryResult => {
	const normalized = normalize(resumeText);
	const typoHits = commonTypos.filter((typo) => containsTerm(resumeText, typo));
	const repeatedWords = normalized.match(/\b([a-z]+)\s+\1\b/g) ?? [];
	const sentences = getSentences(resumeText);
	const longSentences = sentences.filter((sentence) => countWords(sentence) > 32).length;
	const passiveHits = normalized.match(/\b(was|were|been|being|is|are)\s+[a-z]+ed\b/g) ?? [];
	const score = clamp(100 - typoHits.length * 8 - repeatedWords.length * 9 - longSentences * 5 - passiveHits.length * 2);
	const issues = [
		typoHits.length ? `Fix possible typo(s): ${typoHits.slice(0, 5).join(', ')}.` : '',
		repeatedWords.length ? 'Remove repeated adjacent words.' : '',
		longSentences ? 'Split long sentences so recruiters can scan faster.' : '',
		passiveHits.length > 3 ? 'Reduce passive phrasing and use direct ownership verbs.' : '',
	].filter(Boolean);
	const wins = [
		typoHits.length === 0 ? 'No common typo patterns detected.' : '',
		repeatedWords.length === 0 ? 'No repeated adjacent words detected.' : '',
		longSentences <= 1 ? 'Sentence length is generally scannable.' : '',
	].filter(Boolean);
	return { key: 'grammar', label: 'Spelling & Grammar Check', weight: categoryWeights.grammar, score, wins, issues };
};

const scoreKeywords = (resumeText: string, jdText: string) => {
	const keywords = extractKeywords(jdText);
	const matched = keywords.filter((keyword) => containsMeaningfulTerm(resumeText, keyword));
	const missing = keywords.filter((keyword) => !containsMeaningfulTerm(resumeText, keyword));
	const jdWords = countWords(jdText);
	const coverage = percent(matched.length, Math.max(keywords.length, 1));
	const score = jdWords < 40 ? 35 : clamp(coverage * 1.1);
	const issues = [
		jdWords < 40 ? 'Paste a fuller job description for reliable keyword targeting.' : '',
		missing.length ? `Add evidence for priority keyword(s): ${missing.slice(0, 6).join(', ')}.` : '',
		coverage < 60 ? 'Keyword coverage is below the usual safe range for this JD.' : '',
	].filter(Boolean);
	const wins = [
		matched.length ? `${matched.length} JD keyword(s) matched.` : '',
		coverage >= 75 ? 'Keyword coverage is strong for the target role.' : '',
	].filter(Boolean);
	const result: CategoryResult = {
		key: 'keywords',
		label: 'Skills & Keyword Targeting',
		weight: categoryWeights.keywords,
		score,
		wins,
		issues,
	};
	return { result, matched, missing };
};

const scoreAiTone = (resumeText: string): CategoryResult => {
	const phrases = aiTonePhrases.filter((phrase) => containsTerm(resumeText, phrase));
	const sentences = getSentences(resumeText);
	const sentenceLengths = sentences.map(countWords).filter(Boolean);
	const average = sentenceLengths.reduce((sum, value) => sum + value, 0) / Math.max(sentenceLengths.length, 1);
	const variance = sentenceLengths.reduce((sum, value) => sum + Math.abs(value - average), 0) / Math.max(sentenceLengths.length, 1);
	const vagueAdjectives = (normalize(resumeText).match(/\b(dynamic|innovative|robust|strategic|exceptional|seamless)\b/g) ?? []).length;
	const bullets = getBullets(resumeText);
	const quantifiedBullets = countQuantifiedBullets(bullets);
	let risk = phrases.length * 15 + vagueAdjectives * 4;
	if (variance < 4 && sentences.length > 6) risk += 18;
	if (bullets.length >= 4 && quantifiedBullets === 0) risk += 15;
	const score = clamp(100 - risk);
	const issues = [
		phrases.length ? `Replace AI-sounding phrase(s): ${phrases.slice(0, 4).join(', ')}.` : '',
		variance < 4 && sentences.length > 6 ? 'Vary sentence structure so the resume reads less templated.' : '',
		vagueAdjectives > 2 ? 'Replace vague adjectives with concrete scope and outcomes.' : '',
	].filter(Boolean);
	const wins = [
		phrases.length === 0 ? 'No common AI-tone phrases detected.' : '',
		quantifiedBullets > 0 ? 'Measurable outcomes reduce generic tone risk.' : '',
	].filter(Boolean);
	return { key: 'ai', label: 'AI Detection', weight: categoryWeights.ai, score, wins, issues };
};

const metricWords = [
	'accuracy', 'score', 'precision', 'recall', 'f1', 'auc', 'latency', 'performance', 'efficiency', 'conversion',
	'retention', 'revenue', 'cost', 'budget', 'pipeline', 'growth', 'users', 'customers', 'accounts', 'hours',
	'days', 'weeks', 'months', 'projects', 'experiments', 'datasets', 'models', 'clusters', 'qubits', 'codes',
	'decoders', 'simulations', 'benchmarks', 'publications', 'presentations',
];

const quantifiedPattern = /(?:[$€£]\s?\d[\d,.]*\s?[kmb]?)|(?:\b\d+(?:[.,]\d+)?\s?%)|(?:\b\d+(?:[.,]\d+)?\s?(?:x|k|m|b)\b)|(?:\b\d+(?:[.,]\d+)?\s+(?:users?|customers?|accounts?|hours?|days?|weeks?|months?|years?|projects?|experiments?|datasets?|models?|clusters?|qubits?|codes?|decoders?|simulations?|benchmarks?|publications?|presentations?)\b)/i;
const mostlyDatePattern = /^\s*(?:(?:19|20)\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\s|[-–—,/])+\s*$/i;

const hasQuantifiedImpact = (text: string) => {
	const normalized = normalize(text);
	if (!/\d/.test(normalized) || mostlyDatePattern.test(text)) return false;
	if (quantifiedPattern.test(text)) return true;
	return metricWords.some((word) => containsMeaningfulTerm(text, word)) && /\b\d+(?:[.,]\d+)?\b/.test(text);
};

const getQuantifiedEvidence = (text: string) => getEvidenceUnits(text).filter(hasQuantifiedImpact);

const countQuantifiedBullets = (units: string[]) => units.filter(hasQuantifiedImpact).length;

const scoreQuantified = (resumeText: string): CategoryResult => {
	const bullets = getBullets(resumeText);
	const units = getEvidenceUnits(resumeText);
	const quantifiedEvidence = getQuantifiedEvidence(resumeText);
	const quantified = quantifiedEvidence.length;
	const ratio = percent(quantified, Math.max(units.length, 1));
	const scopeHits = metricWords.filter((word) => containsMeaningfulTerm(resumeText, word)).length;
	const bulletCoverage = bullets.length ? percent(countQuantifiedBullets(bullets), bullets.length) : 0;
	const score = clamp(Math.min(quantified, 6) * 10 + Math.min(ratio * 2.4, 30) + Math.min(bulletCoverage * 0.25, 25) + Math.min(scopeHits * 2, 15));
	const issues = [
		bullets.length === 0 ? 'Add bullet points under work experience so quantified outcomes are easier to scan.' : '',
		quantified < 2 ? 'Add more metrics such as percentages, accuracy, scores, scale, time saved, money, or counts.' : '',
		bullets.length > 0 && bulletCoverage < 30 ? 'Move measurable results into bullet points, not only summaries or dates.' : '',
		scopeHits < 2 ? 'Mention business or technical metrics such as accuracy, score, users, time, cost, performance, or scale.' : '',
	].filter(Boolean);
	const wins = [
		quantified > 0 ? `${quantified} quantified achievement(s) detected.` : '',
		quantifiedEvidence[0] ? `Example: ${quantifiedEvidence[0].slice(0, 120)}${quantifiedEvidence[0].length > 120 ? '...' : ''}` : '',
		bulletCoverage >= 45 ? 'Quantified bullet coverage is strong.' : '',
		scopeHits >= 2 ? 'Metric language is present.' : '',
	].filter(Boolean);
	return { key: 'quantified', label: 'Quantified Points', weight: categoryWeights.quantified, score, wins, issues };
};

const buildActions = (categories: CategoryResult[], missing: string[]) => {
	const lowCategories = [...categories].sort((a, b) => a.score - b.score);
	const actions = lowCategories.flatMap((category) => category.issues.map((issue) => `${category.label}: ${issue}`));
	if (missing.length) {
		actions.unshift(`Add role evidence for missing keywords: ${missing.slice(0, 5).join(', ')}.`);
	}
	return unique(actions).slice(0, 6);
};

const bandForScore = (score: number) => {
	if (score >= 85) return { label: 'Role-Ready', className: 'score-ready', summary: 'Strong fit. Tune wording and apply with confidence.' };
	if (score >= 75) return { label: 'Good Draft', className: 'score-good', summary: 'Good base. Fix a few gaps before sending.' };
	if (score >= 60) return { label: 'Needs Work', className: 'score-watch', summary: 'Revise before applying. Focus on keywords and measurable impact.' };
	return { label: 'High Risk', className: 'score-risk', summary: 'Rebuild around the target job description before applying.' };
};

const analyze = (resumeText: string, jdText: string): AnalysisResult => {
	const content = scoreContent(resumeText);
	const mandatory = scoreMandatory(resumeText);
	const grammar = scoreGrammar(resumeText);
	const keywords = scoreKeywords(resumeText, jdText);
	const ai = scoreAiTone(resumeText);
	const quantified = scoreQuantified(resumeText);
	const categories = [content, mandatory, grammar, keywords.result, ai, quantified];
	const weightedScore = categories.reduce((sum, category) => sum + category.score * (category.weight / 100), 0);
	const score = Math.round(clamp(weightedScore));
	const band = bandForScore(score);
	const actions = buildActions(categories, keywords.missing);
	const bullets = getBullets(resumeText);
	const quantifiedBullets = countQuantifiedBullets(bullets.length ? bullets : getEvidenceUnits(resumeText));
	const report = buildReport(score, band.label, categories, keywords.matched, keywords.missing, actions);
	return {
		score,
		band: band.label,
		bandClass: band.className,
		summary: band.summary,
		model: scoringModelName,
		modelType: 'local',
		categories,
		matchedKeywords: keywords.matched,
		missingKeywords: keywords.missing,
		actions,
		report,
		metrics: {
			matched: keywords.matched.length,
			missing: keywords.missing.length,
			bullets: bullets.length,
			quantifiedBullets,
			words: countWords(resumeText),
		},
	};
};

const buildReport = (
	score: number,
	band: string,
	categories: CategoryResult[],
	matchedKeywords: string[],
	missingKeywords: string[],
	actions: string[],
) => {
	const categoryLines = categories
		.map((category) => {
			const issueText = category.issues.length ? category.issues.join(' ') : 'No major issue detected.';
			return `- ${category.label}: ${Math.round(category.score)} / 100. ${issueText}`;
		})
		.join('\n');
	const actionLines = actions.map((action, index) => `${index + 1}. ${action}`).join('\n');
	return `ATS Resume Checkers Report
Model: ${scoringModelName}
Final score: ${score}% (${band})

Category scores:
${categoryLines}

Matched keywords: ${matchedKeywords.slice(0, 20).join(', ') || 'None detected'}
Missing keywords: ${missingKeywords.slice(0, 20).join(', ') || 'None detected'}

Top actions:
${actionLines || 'No urgent action detected.'}

	Note: This heuristic report helps improve resume targeting. It does not guarantee interviews.`;
};

const escapeHtml = (value: string) =>
	value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

const chip = (label: string, tone = 'bg-canvas-soft-2 text-body') =>
	`<span class="rounded-full ${tone} px-2.5 py-1 text-xs font-medium">${escapeHtml(label)}</span>`;

const renderReport = (result: AnalysisResult) => {
	$('#emptyReport').classList.add('hidden');
	$('#reportPanel').classList.remove('hidden');
	$('#overallScore').textContent = String(result.score);
	const scoreBar = $('#scoreBar');
	scoreBar.style.width = `${result.score}%`;
	const band = $('#scoreBand');
	band.textContent = result.band;
	band.className = `rounded-full px-3 py-1 text-sm font-medium ${result.bandClass}`;
	$('#scoreSummary').textContent = result.summary;
	$('#analysisModel').textContent = `Model: ${result.model ?? scoringModelName}`;
	$('#matchedCount').textContent = String(result.metrics.matched);
	$('#missingCount').textContent = String(result.metrics.missing);

	const categoryResults = $('#categoryResults');
	categoryResults.innerHTML = result.categories
		.map((category) => {
			const issueList = category.issues.length
				? category.issues.map((issue) => `<li>${escapeHtml(issue)}</li>`).join('')
				: '<li>No major issue detected.</li>';
			const wins = category.wins.slice(0, 2).map((win) => `<p class="text-xs text-body">${escapeHtml(win)}</p>`).join('');
			return `<article class="card p-4">
				<div class="flex items-start justify-between gap-3">
					<div>
						<h3 class="text-sm font-semibold text-ink">${escapeHtml(category.label)}</h3>
						<p class="mt-1 text-xs text-body">Weight ${category.weight}%</p>
					</div>
					<p class="text-xl font-semibold tabular-nums text-ink">${Math.round(category.score)}</p>
				</div>
				<div class="mt-3 h-1.5 overflow-hidden rounded-full bg-hairline">
					<div class="report-bar h-full rounded-full" style="width: ${Math.round(category.score)}%"></div>
				</div>
				${wins ? `<div class="mt-3 space-y-1">${wins}</div>` : ''}
				<ul class="mt-3 list-disc space-y-1 pl-4 text-xs leading-5 text-body">${issueList}</ul>
			</article>`;
		})
		.join('');

	$('#actionList').innerHTML = result.actions.map((action) => `<li>${escapeHtml(action)}</li>`).join('');
	$('#missingKeywords').innerHTML =
		result.missingKeywords.slice(0, 16).map((keyword) => chip(keyword, 'bg-error-soft text-error')).join('') ||
		chip('No priority gaps detected', 'bg-canvas-soft-2 text-body');
	$('#matchedKeywords').innerHTML =
		result.matchedKeywords.slice(0, 16).map((keyword) => chip(keyword, 'bg-canvas-soft-2 text-body')).join('') ||
		chip('No matches yet', 'bg-canvas-soft-2 text-body');

	const panel = $('[data-checker]') as HTMLElement;
	panel.dataset.report = result.report;
};

const validate = (resumeText: string, jdText: string) => {
	const errors: string[] = [];
	if (countWords(resumeText) < 80) errors.push('Upload a resume PDF or provide at least 80 resume words for a meaningful scan.');
	if (countWords(jdText) < 40) errors.push('Paste at least 40 job description words for keyword matching.');
	return errors;
};

const requestLlmAnalysis = async (resumeText: string, jobDescription: string): Promise<AnalysisResult> => {
	const response = await fetch('/api/analyze', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
		body: JSON.stringify({ resumeText, jobDescription }),
	});
	const payload = await response.json().catch(() => null);

	if (!response.ok) {
		const message = payload?.error ? String(payload.error) : `LLM analysis failed with status ${response.status}.`;
		throw new Error(message);
	}

	return payload as AnalysisResult;
};

const setupChecker = () => {
	const form = $('[data-checker-form]') as HTMLFormElement;
	const resumeInput = $('#resumeText') as HTMLTextAreaElement;
	const jdInput = $('#jobDescription') as HTMLTextAreaElement;
	const fileInput = $('#resumeFile') as HTMLInputElement;
	const fileStatus = $('#fileStatus');
	const reportStatus = $('#reportStatus');
	const submitButton = form.querySelector<HTMLButtonElement>('button[type="submit"]');

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		const errors = validate(resumeInput.value, jdInput.value);
		if (errors.length) {
			reportStatus.textContent = errors.join(' ');
			return;
		}
		try {
			if (submitButton) submitButton.disabled = true;
			reportStatus.textContent = 'Analyzing resume and job description with the LLM...';
			const result = await requestLlmAnalysis(resumeInput.value, jdInput.value);
			renderReport(result);
			reportStatus.textContent = `LLM analysis complete using ${result.model ?? 'the configured model'}.`;
		} catch (error) {
			const message = error instanceof Error ? error.message : 'LLM analysis failed.';
			const fallbackResult = analyze(resumeInput.value, jdInput.value);
			renderReport(fallbackResult);
			reportStatus.textContent = `${message} Showing local fallback analysis instead.`;
		} finally {
			if (submitButton) submitButton.disabled = false;
		}
	});

	$('[data-demo-button]').addEventListener('click', () => {
		resumeInput.value = demoResume;
		jdInput.value = demoJob;
		reportStatus.textContent = 'Demo resume and job description added.';
		renderReport(analyze(resumeInput.value, jdInput.value));
	});

	$('[data-clear-button]').addEventListener('click', () => {
		resumeInput.value = '';
		jdInput.value = '';
		fileInput.value = '';
		fileStatus.textContent = '';
		reportStatus.textContent = '';
		$('#reportPanel').classList.add('hidden');
		$('#emptyReport').classList.remove('hidden');
	});

	fileInput.addEventListener('change', async () => {
		const file = fileInput.files?.[0];
		if (!file) return;
		if (file.size > 5 * 1024 * 1024) {
			fileStatus.textContent = 'Choose a file under 5 MB.';
			return;
		}
		try {
			fileInput.disabled = true;
			if (submitButton) submitButton.disabled = true;
			fileStatus.textContent = file.name.toLowerCase().endsWith('.pdf') ? `Parsing ${file.name}…` : `Reading ${file.name}…`;
			const result = await readResumeFile(file);
			resumeInput.value = result.text;
			const wordCount = countWords(result.text);
			if (wordCount < 40) {
				fileStatus.textContent = `${file.name} was read, but only ${wordCount} words were extracted. This PDF may be scanned or image-only; use OCR or paste text.`;
				return;
			}
			const pageText = result.pageCount === 1 ? '1 page' : `${result.pageCount} pages`;
			fileStatus.textContent = `${file.name} parsed from ${pageText}; ${wordCount} words extracted. Review the text, then analyze.`;
		} catch {
			fileStatus.textContent = 'Could not parse this file. Try a selectable-text PDF, run OCR, or paste the resume text.';
		} finally {
			fileInput.disabled = false;
			if (submitButton) submitButton.disabled = false;
		}
	});

	$('[data-copy-report]').addEventListener('click', async () => {
		const report = ($('[data-checker]') as HTMLElement).dataset.report ?? '';
		if (!report) return;
		await navigator.clipboard.writeText(report);
		reportStatus.textContent = 'Report copied.';
	});

	$('[data-download-report]').addEventListener('click', () => {
		const report = ($('[data-checker]') as HTMLElement).dataset.report ?? '';
		if (!report) return;
		const blob = new Blob([report], { type: 'text/plain;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = 'ats-resume-check-report.txt';
		anchor.click();
		URL.revokeObjectURL(url);
		reportStatus.textContent = 'Report downloaded.';
	});
};

setupChecker();
