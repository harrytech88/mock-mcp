import { z } from 'zod';

export interface McpTool {
  name: string;
  group: string;
  title: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  schema: z.ZodTypeAny;
  handler: (args: any) => Promise<unknown>;
}

export function defineTool<T extends z.ZodTypeAny>(def: {
  name: string;
  group: string;
  title: string;
  description: string;
  readOnly?: boolean;
  destructive?: boolean;
  schema: T;
  handler: (args: z.infer<T>) => Promise<unknown>;
}): McpTool {
  return {
    name: def.name,
    group: def.group,
    title: def.title,
    description: def.description,
    readOnly: def.readOnly ?? false,
    destructive: def.destructive ?? false,
    schema: def.schema,
    handler: def.handler as (args: any) => Promise<unknown>,
  };
}

export function toolJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}
