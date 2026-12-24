/**
 * Experimental modules.
 *
 * Nothing in this list is used by the mcca CLI, the interactive shell, the web console or the MCP server:
 * the runtime path is bin/mcca.ts / src/mcp/index.ts -> AgentRuntime -> ExecutionLoop -> OS controller + planner.
 * These are library building blocks with a clear path into the product (browser automation over CDP,
 * accessibility trees, focus checks, Xvfb seats, session traces, skill bundles, world-model storage,
 * vision-model providers, human takeover, signed compliance attestations). They have unit tests but are
 * not live-tested on a real desktop, and their APIs may change in any release. Compliance attestation is
 * Ed25519-signed, not zero-knowledge. v0.7.0 removed the heuristic prototypes (see CHANGELOG.md).
 *
 * tests/architecture/experimental_boundary.test.ts fails when a runtime file starts importing one of these,
 * or when a new module is neither on the runtime path nor listed here.
 */

export * from './cli/TerminalController.ts';

export * from './learning/WebSearchRetriever.ts';
export * from './learning/bundle/SkillBundleManager.ts';
export * from './learning/multimodal/DemonstrationRecorder.ts';
export * from './learning/recovery/BacktrackingManager.ts';
export * from './learning/storage/IUIWorldModelStorage.ts';
export * from './learning/storage/SQLiteWorldModelStorage.ts';

export * from './os/browser/CDPBrowserBridge.ts';
export * from './os/browser/HybridEngineRouter.ts';
export * from './os/replay/SessionReplayer.ts';
export * from './os/virtual/MultiSeatDesktopManager.ts';
export * from './os/window/FocusGuard.ts';

export * from './perception/AccessibilityTree.ts';
export * from './perception/vlm/ClaudeVLMProvider.ts';
export * from './perception/vlm/IVLMProvider.ts';
export * from './perception/vlm/LocalOllamaVLMProvider.ts';
export * from './perception/vlm/OpenAIVLMProvider.ts';
export * from './perception/vlm/OpenRouterVLMProvider.ts';
export * from './perception/vlm/UniversalLLMProvider.ts';
export * from './perception/vlm/VLMErrors.ts';
export * from './perception/vlm/VLMProviderFactory.ts';

export * from './safety/attestation/ComplianceAttestor.ts';
export * from './safety/hitl/HumanTakeoverManager.ts';
