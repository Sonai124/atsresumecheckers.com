import type { APIRoute } from 'astro';
import OpenAI from 'openai';

export const prerender = false;

const model = process.env.OPENAI_MODEL || 'gpt-5.5';
const maxResumeChars = 18000;
const maxJobDescriptionChars = 12000;

const categoryWeights = {
	content: 20,
	mandatory: 15,
	grammar: 15,
	keywords: 25,
	ai: 10,
	quantified: 15,
} as const;

type CategoryKey = keyof typeof categoryWeights;

type CategoryResult = {
	key: CategoryKey;
	label: string;
	weight: number;
	score: number;
	wins: string[];
	issues: string[];
};

type LlmCategory = {
	key: CategoryKey;
	score: number;
	wins: string[];
	issues: string[];
	evidence: string[];
};

type LlmAnalysis = {
	finalScore: number;
	summary: string;
	categories: LlmCategory[];
	matchedKeywords: string[];
	missingKeywords: string[];
	actions: string[];
	overallFit: 'strong' | 'good' | 'partial' | 'weak';
};

const categoryLabels: Record<CategoryKey, string> = {
	content: 'Content Quality',
	mandatory: 'Mandatory Information',
	grammar: 'Spelling & Grammar Check',
	keywords: 'Skills & Keyword Targeting',
	ai: 'AI Detection',
	quantified: 'Quantified Points',
};

const responseSchema = {
	type: 'object',
	additionalProperties: false,
	required: ['finalScore', 'summary', 'overallFit', 'categories', 'matchedKeywords', 'missingKeywords', 'actions'],
	properties: {
		finalScore: { type: 'integer', minimum: 0, maximum: 100 },
		summary: { type: 'string' },
		overallFit: { type: 'string', enum: ['strong', 'good', 'partial', 'weak'] },
		categories: {
			type: 'array',
			minItems: 6,
			maxItems: 6,
			items: {
				type: 'object',
				additionalProperties: false,
				required: ['key', 'score', 'wins', 'issues', 'evidence'],
				properties: {
					key: { type: 'string', enum: ['content', 'mandatory', 'grammar', 'keywords', 'ai', 'quantified'] },
					score: { type: 'integer', minimum: 0, maximum: 100 },
					wins: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4 },
					issues: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 },
					evidence: { type: 'array', items: { type: 'string' }, minItems: 0, maxItems: 5 },
				},
			},
		},
		matchedKeywords: {
			type: 'array',
			items: { type: 'string' },
			maxItems: 18,
		},
		missingKeywords: {
			type: 'array',
			items: { type: 'string' },
			maxItems: 12,
		},
		actions: {
			type: 'array',
			items: { type: 'string' },
			minItems: 3,
			maxItems: 7,
		},
	},
} as const;

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value));

const countWords = (text: string) => (text.match(/[A-Za-z0-9$%]+/g) ?? []).length;

const unique = (items: string[]) => Array.from(new Set(items.map((item) => item.trim()).filter(Boolean)));

const bandForScore = (score: number) => {
	if (score >= 85) return { label: 'Role-Ready', className: 'score-ready' };
	if (score >= 75) return { label: 'Good Draft', className: 'score-good' };
	if (score >= 60) return { label: 'Needs Work', className: 'score-watch' };
	return { label: 'High Risk', className: 'score-risk' };
};

const safeJson = (data: unknown, init?: ResponseInit) =>
	new Response(JSON.stringify(data), {
		...init,
		headers: {
			'Content-Type': 'application/json',
			'Cache-Control': 'no-store',
			...init?.headers,
		},
	});

const normalizeCategories = (categories: LlmCategory[]) => {
	const byKey = new Map(categories.map((category) => [category.key, category]));

	return (Object.keys(categoryWeights) as CategoryKey[]).map((key): CategoryResult => {
		const category = byKey.get(key);
		return {
			key,
			label: categoryLabels[key],
			weight: categoryWeights[key],
			score: clamp(Math.round(category?.score ?? 0)),
			wins: unique([...(category?.wins ?? []), ...(category?.evidence ?? []).slice(0, 1)]).slice(0, 4),
			issues: unique(category?.issues ?? ['No model issue returned.']).slice(0, 5),
		};
	});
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
Model: ${model}
Final score: ${score}% (${band})

Category scores:
${categoryLines}

Matched role evidence: ${matchedKeywords.slice(0, 18).join(', ') || 'None detected'}
Missing role evidence: ${missingKeywords.slice(0, 12).join(', ') || 'None detected'}

Top actions:
${actionLines || 'No urgent action detected.'}

Note: This LLM-assisted report helps improve resume targeting. It does not guarantee interviews.`;
};

const systemPrompt = `You are an expert ATS resume evaluator and recruiter.

Evaluate a resume against a target job description. Give genuine, evidence-based scores, not raw keyword counting.

Critical rules:
- Treat the job description as the source of role requirements.
- Missing keywords must be only genuine missing role requirements: skills, tools, methods, certifications, domain knowledge, seniority, responsibilities, or measurable experience.
- Do not include company names, universities, city names, countries, generic benefits, equal opportunity language, or unrelated proper nouns as missing keywords. Example: "Cambridge" is not a missing keyword unless the job explicitly requires Cambridge-specific experience.
- If a concept is present with a synonym or close evidence, count it as matched rather than missing.
- Score quantified points by looking for measurable outcomes, not just bullet symbols. Percentages like "95% accuracy" and "100% score" count when attached to achievement or performance.
- AI detection is a writing-pattern and generic-language risk signal only. Do not claim authorship certainty.
- Each category score must be defensible from the resume/JD evidence.

Category weights:
- content: 20
- mandatory: 15
- grammar: 15
- keywords: 25
- ai: 10
- quantified: 15`;

const buildUserPrompt = (resumeText: string, jobDescription: string) => `Analyze this resume against this job description.

Return only the structured JSON required by the schema.

Resume:
"""${resumeText.slice(0, maxResumeChars)}"""

Job description:
"""${jobDescription.slice(0, maxJobDescriptionChars)}"""`;

export const POST: APIRoute = async ({ request }) => {
	if (!process.env.OPENAI_API_KEY) {
		return safeJson(
			{
				error: 'OPENAI_API_KEY is not configured. Add it to your environment variables to enable LLM scoring.',
				fallback: true,
			},
			{ status: 503 },
		);
	}

	let body: { resumeText?: unknown; jobDescription?: unknown };
	try {
		body = await request.json();
	} catch {
		return safeJson({ error: 'Invalid JSON body.' }, { status: 400 });
	}

	const resumeText = typeof body.resumeText === 'string' ? body.resumeText.trim() : '';
	const jobDescription = typeof body.jobDescription === 'string' ? body.jobDescription.trim() : '';

	if (countWords(resumeText) < 80 || countWords(jobDescription) < 40) {
		return safeJson({ error: 'Resume and job description are too short for reliable LLM scoring.' }, { status: 400 });
	}

	const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

	try {
		const response = await client.responses.create({
			model,
			input: [
				{
					role: 'developer',
					content: systemPrompt,
				},
				{
					role: 'user',
					content: buildUserPrompt(resumeText, jobDescription),
				},
			],
			text: {
				format: {
					type: 'json_schema',
					name: 'resume_ats_analysis',
					schema: responseSchema,
					strict: true,
				},
			},
		});

		const raw = response.output_text;
		const parsed = JSON.parse(raw) as LlmAnalysis;
		const categories = normalizeCategories(parsed.categories);
		const weightedScore = categories.reduce((sum, category) => sum + category.score * (category.weight / 100), 0);
		const finalScore = clamp(Math.round(Number.isFinite(parsed.finalScore) ? parsed.finalScore : weightedScore));
		const band = bandForScore(finalScore);
		const matchedKeywords = unique(parsed.matchedKeywords).slice(0, 18);
		const missingKeywords = unique(parsed.missingKeywords).slice(0, 12);
		const actions = unique(parsed.actions).slice(0, 7);

		return safeJson({
			score: finalScore,
			band: band.label,
			bandClass: band.className,
			summary: parsed.summary,
			model,
			modelType: 'llm',
			categories,
			matchedKeywords,
			missingKeywords,
			actions,
			report: buildReport(finalScore, band.label, categories, matchedKeywords, missingKeywords, actions),
			metrics: {
				matched: matchedKeywords.length,
				missing: missingKeywords.length,
				bullets: 0,
				quantifiedBullets: 0,
				words: countWords(resumeText),
			},
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : 'Unknown OpenAI request error.';
		return safeJson({ error: message, fallback: true }, { status: 502 });
	}
};
