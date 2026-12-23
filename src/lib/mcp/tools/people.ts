import { z } from 'zod';
import { defineTool } from '../define';
import * as people from '../../services/people';

const G = 'Workday';
const dateOnly = z.string().describe('Date in YYYY-MM-DD format');

export const peopleTools = [
  defineTool({
    name: 'people_list_employees',
    group: G,
    title: 'List employees (Workday worker directory)',
    description: 'List employees with job title, department, location, manager, hire date, tenure, employment type and status. Filter by text, department, location or status.',
    readOnly: true,
    schema: z.object({
      q: z.string().optional().describe('Text filter on name, email, job title, department or employee id'),
      department: z.string().optional(),
      location: z.string().optional(),
      status: z.string().optional().describe('active, on_leave, suspended, terminated'),
      limit: z.number().int().min(1).max(300).optional(),
    }),
    handler: (a) => people.listEmployees(a),
  }),
  defineTool({
    name: 'people_get_employee',
    group: G,
    title: 'Get an employee profile',
    description: 'Get an employee\'s profile with manager, direct reports and recent time-off history.',
    readOnly: true,
    schema: z.object({ email: z.string() }),
    handler: (a) => people.getEmployee(a.email),
  }),
  defineTool({
    name: 'people_update_employee',
    group: G,
    title: 'Update an employee record',
    description: 'Update HR attributes of an employee: job title, department, location, manager, phone, employment type, timezone or status (active, on_leave, suspended, terminated).',
    schema: z.object({
      email: z.string(),
      jobTitle: z.string().optional(),
      department: z.string().optional(),
      location: z.string().optional(),
      managerEmail: z.string().nullable().optional(),
      phone: z.string().nullable().optional(),
      status: z.enum(['active', 'on_leave', 'suspended', 'terminated']).optional(),
      employmentType: z.string().optional(),
      timezone: z.string().optional(),
    }),
    handler: (a) => {
      const { email, ...patch } = a;
      return people.updateEmployee(email, patch);
    },
  }),
  defineTool({
    name: 'people_submit_time_off',
    group: G,
    title: 'Submit a time-off request',
    description: 'Submit a PTO, Sick, Parental, Unpaid or Training request for an employee. Business days (Mon–Fri) are calculated automatically when `days` is omitted. The approver defaults to the employee\'s manager. Overlapping pending/approved requests are rejected.',
    schema: z.object({
      employeeEmail: z.string().optional().describe('Employee taking leave (defaults to the acting user)'),
      type: z.enum(['PTO', 'Sick', 'Parental', 'Unpaid', 'Training']).optional(),
      startDate: dateOnly,
      endDate: dateOnly,
      days: z.number().positive().optional().describe('Override the auto-calculated business days'),
      reason: z.string().optional(),
      approverEmail: z.string().optional().describe('Approver (defaults to the employee\'s manager)'),
    }),
    handler: (a) => people.submitTimeOff(a),
  }),
  defineTool({
    name: 'people_list_time_off',
    group: G,
    title: 'List time-off requests',
    description: 'List time-off requests filtered by employee, status (pending, approved, rejected, cancelled) and/or approver. Pending requests are listed first.',
    readOnly: true,
    schema: z.object({ employee: z.string().optional(), status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(), approver: z.string().optional(), limit: z.number().int().min(1).max(300).optional() }),
    handler: (a) => people.listTimeOff(a),
  }),
  defineTool({
    name: 'people_decide_time_off',
    group: G,
    title: 'Approve or reject a time-off request',
    description: 'Approve or reject a pending time-off request. Only the designated approver or an HR partner (People department) may decide; pass actor to act on their behalf.',
    schema: z.object({ id: z.number().int(), decision: z.enum(['approve', 'reject']), actor: z.string().optional(), note: z.string().optional() }),
    handler: (a) => people.decideTimeOff(a.id, a.decision, a.actor, a.note),
  }),
  defineTool({
    name: 'people_who_is_out',
    group: G,
    title: 'Who is out of office',
    description: 'List employees with approved time off overlapping a date range (defaults to today through the next 14 days).',
    readOnly: true,
    schema: z.object({ start: dateOnly.optional(), end: dateOnly.optional() }),
    handler: (a) => people.whoIsOut(a),
  }),
];
