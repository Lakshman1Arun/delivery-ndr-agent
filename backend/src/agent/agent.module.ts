import { Global, Module } from '@nestjs/common';
import { AgentOrchestrator } from './agent.orchestrator';
import { LlmService } from './llm/llm.service';

/**
 * Global: the orchestrator is consumed by conversations, ndr and reminders
 * modules in addition to controllers.
 */
@Global()
@Module({
  providers: [AgentOrchestrator, LlmService],
  exports: [AgentOrchestrator, LlmService],
})
export class AgentModule {}
