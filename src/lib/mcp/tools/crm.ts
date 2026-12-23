import { z } from 'zod';
import { defineTool } from '../define';
import * as crm from '../../services/crm';

const G = 'Salesforce';
const stage = z.enum(crm.STAGES as unknown as [string, ...string[]]);
const leadStatus = z.enum(['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted']);
const dateOnly = z.string().describe('Date in YYYY-MM-DD format');

export const crmTools = [
  defineTool({
    name: 'crm_pipeline_summary',
    group: G,
    title: 'Sales pipeline summary',
    description: 'Aggregated CRM metrics: open pipeline value and weighted value, closed-won totals (all time and this quarter), counts and amounts by stage, leads by status, open activities and top open opportunities.',
    readOnly: true,
    schema: z.object({}),
    handler: () => crm.pipelineSummary(),
  }),
  defineTool({
    name: 'crm_list_accounts',
    group: G,
    title: 'List accounts',
    description: 'List CRM accounts with industry, employees, owner, contact count, opportunity count and open pipeline value.',
    readOnly: true,
    schema: z.object({ q: z.string().optional(), industry: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
    handler: (a) => crm.listAccounts(a),
  }),
  defineTool({
    name: 'crm_get_account',
    group: G,
    title: 'Get account with contacts and opportunities',
    description: 'Get a single account with all of its contacts and opportunities.',
    readOnly: true,
    schema: z.object({ accountId: z.number().int() }),
    handler: (a) => crm.getAccount(a.accountId),
  }),
  defineTool({
    name: 'crm_create_account',
    group: G,
    title: 'Create an account',
    description: 'Create a CRM account (company). The owner defaults to the acting user.',
    schema: z.object({
      name: z.string().min(1),
      industry: z.string().optional(),
      website: z.string().optional(),
      employees: z.number().int().min(0).optional(),
      annualRevenue: z.number().min(0).optional(),
      ownerEmail: z.string().optional(),
      type: z.string().optional().describe('e.g. Customer, Prospect, Partner'),
      billingCountry: z.string().optional(),
      phone: z.string().optional(),
    }),
    handler: (a) => crm.createAccount(a),
  }),
  defineTool({
    name: 'crm_list_contacts',
    group: G,
    title: 'List contacts',
    description: 'List contacts, optionally filtered by account or text.',
    readOnly: true,
    schema: z.object({ accountId: z.number().int().optional(), q: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
    handler: (a) => crm.listContacts(a),
  }),
  defineTool({
    name: 'crm_create_contact',
    group: G,
    title: 'Create a contact',
    description: 'Create a contact, optionally linked to an account.',
    schema: z.object({ accountId: z.number().int().optional(), name: z.string().min(1), title: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), ownerEmail: z.string().optional() }),
    handler: (a) => crm.createContact(a),
  }),
  defineTool({
    name: 'crm_list_leads',
    group: G,
    title: 'List leads',
    description: 'List sales leads filtered by status (New, Contacted, Qualified, Unqualified, Converted), owner or text.',
    readOnly: true,
    schema: z.object({ status: leadStatus.optional(), q: z.string().optional(), owner: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
    handler: (a) => crm.listLeads(a),
  }),
  defineTool({
    name: 'crm_create_lead',
    group: G,
    title: 'Create a lead',
    description: 'Create a new sales lead. Owner defaults to the acting user; status defaults to New.',
    schema: z.object({ name: z.string().min(1), company: z.string().optional(), title: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), source: z.string().optional(), status: leadStatus.optional(), rating: z.enum(['Hot', 'Warm', 'Cold']).optional(), ownerEmail: z.string().optional(), notes: z.string().optional() }),
    handler: (a) => crm.createLead(a),
  }),
  defineTool({
    name: 'crm_update_lead',
    group: G,
    title: 'Update a lead',
    description: 'Update fields on a lead, including its status (New, Contacted, Qualified, Unqualified, Converted).',
    schema: z.object({ leadId: z.number().int(), name: z.string().optional(), company: z.string().optional(), title: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), source: z.string().optional(), status: leadStatus.optional(), rating: z.enum(['Hot', 'Warm', 'Cold']).optional(), ownerEmail: z.string().optional(), notes: z.string().optional() }),
    handler: (a) => {
      const { leadId, ...patch } = a;
      return crm.updateLead(leadId, patch);
    },
  }),
  defineTool({
    name: 'crm_list_opportunities',
    group: G,
    title: 'List opportunities',
    description: 'List sales opportunities with stage, amount, probability, weighted amount, close date, account and owner. Filter by stage, account, owner, text, or openOnly=true.',
    readOnly: true,
    schema: z.object({ stage: stage.optional(), accountId: z.number().int().optional(), owner: z.string().optional(), q: z.string().optional(), openOnly: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() }),
    handler: (a) => crm.listOpportunities(a),
  }),
  defineTool({
    name: 'crm_create_opportunity',
    group: G,
    title: 'Create an opportunity',
    description: 'Create a sales opportunity. Probability defaults from the stage (Prospecting 10% … Negotiation/Review 80%, Closed Won 100%, Closed Lost 0%) unless provided.',
    schema: z.object({ name: z.string().min(1), accountId: z.number().int().optional(), stage: stage.optional(), amount: z.number().min(0).optional(), closeDate: dateOnly.optional(), probability: z.number().int().min(0).max(100).optional(), ownerEmail: z.string().optional(), leadSource: z.string().optional(), nextStep: z.string().optional() }),
    handler: (a) => crm.createOpportunity(a),
  }),
  defineTool({
    name: 'crm_update_opportunity',
    group: G,
    title: 'Update an opportunity (move stage, amount, close date…)',
    description: 'Update an opportunity. When the stage changes, probability is automatically updated from the stage unless explicitly provided. Use this to advance deals or mark them Closed Won / Closed Lost.',
    schema: z.object({ opportunityId: z.number().int(), name: z.string().optional(), accountId: z.number().int().nullable().optional(), stage: stage.optional(), amount: z.number().min(0).optional(), closeDate: dateOnly.nullable().optional(), probability: z.number().int().min(0).max(100).optional(), ownerEmail: z.string().optional(), leadSource: z.string().optional(), nextStep: z.string().optional() }),
    handler: (a) => {
      const { opportunityId, ...patch } = a;
      return crm.updateOpportunity(opportunityId, patch);
    },
  }),
  defineTool({
    name: 'crm_list_activities',
    group: G,
    title: 'List CRM tasks and activities',
    description: 'List tasks, calls, meetings and emails (open ones first), optionally filtered by status, owner or related record.',
    readOnly: true,
    schema: z.object({ status: z.enum(['Open', 'Completed']).optional(), owner: z.string().optional(), relatedToType: z.enum(['Account', 'Opportunity', 'Lead']).optional(), relatedToId: z.number().int().optional(), limit: z.number().int().min(1).max(200).optional() }),
    handler: (a) => crm.listActivities(a),
  }),
  defineTool({
    name: 'crm_create_activity',
    group: G,
    title: 'Create a CRM task or activity',
    description: 'Create a task, call, meeting or email, optionally linked to an Account, Opportunity or Lead.',
    schema: z.object({ subject: z.string().min(1), type: z.enum(['Task', 'Call', 'Meeting', 'Email']).optional(), dueDate: dateOnly.optional(), relatedToType: z.enum(['Account', 'Opportunity', 'Lead']).optional(), relatedToId: z.number().int().optional(), ownerEmail: z.string().optional(), notes: z.string().optional() }),
    handler: (a) => crm.createActivity(a),
  }),
  defineTool({
    name: 'crm_update_activity',
    group: G,
    title: 'Update or complete a CRM activity',
    description: 'Change the status (Open/Completed), due date, notes or owner of an activity.',
    schema: z.object({ activityId: z.number().int(), status: z.enum(['Open', 'Completed']).optional(), dueDate: dateOnly.nullable().optional(), notes: z.string().optional(), ownerEmail: z.string().optional() }),
    handler: (a) => {
      const { activityId, ...patch } = a;
      return crm.updateActivity(activityId, patch);
    },
  }),
];
