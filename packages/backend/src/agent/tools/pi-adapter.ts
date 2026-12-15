import { defineTool, textResult, type TaskoraAgentTool } from './taskora-tool';
import type { AnySharedTool } from './tool-definition';

/** 将协议无关的共享工具定义适配为内置 Assistant（pi-agent-core）工具。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous tool set
export function toPiAgentTool(tool: AnySharedTool): TaskoraAgentTool<any> {
  return defineTool({
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: tool.parameters,
    ...(tool.approvalRequired ? { destructive: true } : {}),
    execute: async (_id, params) => textResult(await tool.execute(params)),
  });
}
