import "server-only";
import type { z } from "zod";
import type { Permission } from "@/domain/permissions";
import type { Command } from "../context";

export interface CommandDef {
  permission: Permission;
  schema: z.ZodType;
  handler: (c: Command, input: any) => Promise<{ id: string } & Record<string, unknown>>;
}
/** Keeps the input type of each handler tied to its schema. */
export const define = <S extends z.ZodType>(permission: Permission, schema: S, handler: (c: Command, input: z.output<S>) => Promise<{ id: string } & Record<string, unknown>>): CommandDef => ({ permission, schema, handler });
