import { z } from 'zod';
import { defineTool } from '../define';
import * as competency from '../../services/competency';

const G = 'Competency';
const ref = z.union([z.string(), z.number().int()]);
const category = z.enum(['technical', 'behavioral', 'leadership', 'domain']);
const jobFamily = z.enum(['all', 'engineering', 'sales', 'people', 'finance', 'product', 'it', 'leadership']);
const reviewType = z.enum(['annual', 'mid_year', 'probation', 'ojt_review', 'quarterly']);
const status = z.enum(['draft', 'self_submitted', 'manager_reviewed', 'finalized']);
const rating = z.number().int().min(1).max(5);
const ratingInput = z.object({
  competencyId: ref.optional().describe('Competency id or code (or use competencyCode)'),
  competencyCode: z.string().optional().describe('Competency code, e.g. "TECH-CLOUD"'),
  rating,
  comment: z.string().optional(),
});

export const competencyTools = [
  defineTool({
    name: 'competency_summary',
    group: G,
    title: 'Competency assessment dashboard summary',
    description: 'Workforce competency overview: competency catalog size, assessments by workflow status (draft, self_submitted, manager_reviewed, finalized), average overall score, share of employees meeting/exceeding expectations, average score by department, biggest skill gaps and recently finalized assessments.',
    readOnly: true,
    schema: z.object({}),
    handler: () => competency.summary(),
  }),
  defineTool({
    name: 'competency_list_competencies',
    group: G,
    title: 'List the competency framework',
    description: 'List competencies (skills/behaviours) with code, name, category (technical/behavioral/leadership/domain), job family, required target level on the 1-5 scale, weight, recommended training course codes for closing gaps and status.',
    readOnly: true,
    schema: z.object({ category: category.optional(), jobFamily: jobFamily.optional(), status: z.enum(['active', 'archived']).optional(), q: z.string().optional() }),
    handler: (a) => competency.listCompetencies(a),
  }),
  defineTool({
    name: 'competency_create_competency',
    group: G,
    title: 'Create a competency',
    description: 'Add a competency to the framework: unique code, name, category, job family (which employees it applies to), required target level (1-5, default 3), weight (default 1) and optional training course codes recommended when an employee is below target.',
    schema: z.object({
      code: z.string().describe('Unique code, e.g. "TECH-SQL"'),
      name: z.string().min(1),
      category: category.optional(),
      jobFamily: jobFamily.optional().describe('Defaults to all'),
      description: z.string().optional(),
      targetLevel: rating.optional().describe('Required level 1-5 (default 3)'),
      weight: z.number().min(0.1).max(10).optional(),
      courseCodes: z.array(z.string()).optional().describe('Training course codes recommended when below target, e.g. ["EMP-302"]'),
    }),
    handler: (a) => competency.createCompetency(a),
  }),
  defineTool({
    name: 'competency_update_competency',
    group: G,
    title: 'Update a competency',
    description: 'Update name, category, job family, description, target level, weight, recommended course codes or archive a competency. Target level and weight are snapshotted into each new assessment.',
    schema: z.object({
      competency: ref.describe('Competency id or code'),
      name: z.string().optional(),
      category: category.optional(),
      jobFamily: jobFamily.optional(),
      description: z.string().optional(),
      targetLevel: rating.optional(),
      weight: z.number().min(0.1).max(10).optional(),
      courseCodes: z.array(z.string()).optional(),
      status: z.enum(['active', 'archived']).optional(),
    }),
    handler: (a) => {
      const { competency: compRef, ...patch } = a;
      return competency.updateCompetency(compRef, patch);
    },
  }),
  defineTool({
    name: 'competency_list_assessments',
    group: G,
    title: 'List competency assessments',
    description: 'List employee assessments with employee, reviewer, period, review type, workflow status (draft → self_submitted → manager_reviewed → finalized), overall score (1-5), level label and rating progress. Filter by employee, reviewer, period, status, department or text.',
    readOnly: true,
    schema: z.object({
      employee: z.string().optional().describe('Employee email'),
      reviewer: z.string().optional().describe('Reviewer email'),
      period: z.string().optional().describe('e.g. "2026-H2"'),
      status: status.optional(),
      department: z.string().optional(),
      q: z.string().optional(),
      limit: z.number().int().min(1).max(300).optional(),
    }),
    handler: (a) => competency.listAssessments(a),
  }),
  defineTool({
    name: 'competency_get_assessment',
    group: G,
    title: 'Get a competency assessment in detail',
    description: 'Get an assessment with employee & reviewer info, every competency item (target level, self rating, manager rating, final rating, gap, comments), overall score and level, strengths/gaps/development plan, progress counts, and training courses recommended to close the gaps.',
    readOnly: true,
    schema: z.object({ assessmentId: z.number().int() }),
    handler: (a) => competency.getAssessment(a.assessmentId),
  }),
  defineTool({
    name: 'competency_create_assessment',
    group: G,
    title: 'Start a competency assessment for an employee',
    description: 'Create a draft assessment for a directory user in a period (e.g. "2026-H2"). The reviewer defaults to the employee\'s manager. Items are generated from active competencies of the job family derived from the employee\'s department plus "all" (override with jobFamily or competencyIds). One assessment per employee + period.',
    schema: z.object({
      employeeEmail: z.string(),
      period: z.string().describe('Review period, e.g. "2026-H2"'),
      reviewType: reviewType.optional().describe('Defaults to annual'),
      reviewerEmail: z.string().optional().describe('Defaults to the employee\'s manager'),
      dueDate: z.string().optional().describe('YYYY-MM-DD'),
      jobFamily: jobFamily.optional().describe('Override the job family used to pick competencies'),
      competencyIds: z.array(ref).optional().describe('Explicit list of competency ids/codes to assess (overrides job family selection)'),
      actor: z.string().optional(),
    }),
    handler: (a) => competency.createAssessment(a),
  }),
  defineTool({
    name: 'competency_submit_self_assessment',
    group: G,
    title: 'Submit the employee self-assessment',
    description: 'Employee self-rating step (draft → self_submitted). Rate every competency of the assessment on the 1-5 scale with optional comments. All items must be rated before the status moves on.',
    schema: z.object({
      assessmentId: z.number().int(),
      ratings: z.array(ratingInput).min(1).describe('Self ratings: [{ competencyId | competencyCode, rating 1-5, comment? }]'),
      comment: z.string().optional().describe('Overall self-assessment comment'),
      actor: z.string().optional(),
    }),
    handler: (a) => competency.submitSelfAssessment(a.assessmentId, { ratings: a.ratings as any, comment: a.comment, actor: a.actor }),
  }),
  defineTool({
    name: 'competency_submit_manager_review',
    group: G,
    title: 'Submit the manager review',
    description: 'Manager rating step (self_submitted → manager_reviewed). Rate every competency on the 1-5 scale with optional comments, and optionally record strengths, gaps and a development plan. All items must be rated.',
    schema: z.object({
      assessmentId: z.number().int(),
      ratings: z.array(ratingInput).min(1).describe('Manager ratings: [{ competencyId | competencyCode, rating 1-5, comment? }]'),
      strengths: z.string().optional(),
      gaps: z.string().optional(),
      developmentPlan: z.string().optional(),
      comment: z.string().optional().describe('Overall reviewer comment'),
      actor: z.string().optional(),
    }),
    handler: (a) => competency.submitManagerReview(a.assessmentId, { ratings: a.ratings as any, strengths: a.strengths, gaps: a.gaps, developmentPlan: a.developmentPlan, comment: a.comment, actor: a.actor }),
  }),
  defineTool({
    name: 'competency_finalize_assessment',
    group: G,
    title: 'Finalize a competency assessment (optional calibration)',
    description: 'Final step (manager_reviewed → finalized): final rating = manager rating, optionally overridden by calibration ratings. Computes the weighted overall score (1-5) and level label (Needs Improvement / Developing / Proficient / Strong / Outstanding), auto-fills strengths/gaps when empty, and returns recommended training courses for every competency below target.',
    schema: z.object({
      assessmentId: z.number().int(),
      calibration: z.array(ratingInput).optional().describe('Optional calibrated final ratings overriding the manager rating'),
      strengths: z.string().optional(),
      gaps: z.string().optional(),
      developmentPlan: z.string().optional(),
      comment: z.string().optional(),
      actor: z.string().optional(),
    }),
    handler: (a) => competency.finalizeAssessment(a.assessmentId, { calibration: a.calibration as any, strengths: a.strengths, gaps: a.gaps, developmentPlan: a.developmentPlan, comment: a.comment, actor: a.actor }),
  }),
  defineTool({
    name: 'competency_delete_assessment',
    group: G,
    title: 'Delete a draft assessment',
    description: 'Delete a competency assessment. Only allowed while it is still in draft (not yet self-submitted).',
    destructive: true,
    schema: z.object({ assessmentId: z.number().int() }),
    handler: (a) => competency.deleteAssessment(a.assessmentId),
  }),
  defineTool({
    name: 'competency_employee_profile',
    group: G,
    title: 'Employee competency profile & history',
    description: '360° competency view of a directory user: assessment history, latest finalized overall score/level, current skill profile (final rating vs target level per competency with gaps) and recommended training courses to close those gaps.',
    readOnly: true,
    schema: z.object({ email: z.string().describe('Employee email') }),
    handler: (a) => competency.employeeProfile(a.email),
  }),
];
