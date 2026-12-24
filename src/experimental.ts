/**
 * Experimental modules.
 *
 * Nothing in this list is used by the mcca CLI, the interactive shell, the web console or the MCP server:
 * the runtime path is bin/mcca.ts / src/mcp/index.ts -> AgentRuntime -> ExecutionLoop -> OS controller + planner.
 * These modules are kept as library building blocks (they have unit tests), but they are not live-tested on a
 * real desktop, their APIs may change or disappear in any release, and several are prototypes:
 * the micro-plugin synthesizer runs code in node:vm (not a security sandbox), the swarm mesh and WebRTC
 * signaler only exchange messages, the privileged daemon is an in-process stand-in, and compliance attestation
 * is Ed25519-signed, not zero-knowledge.
 *
 * tests/experimental_boundary.test.ts fails when a runtime file starts importing one of these, or when a new
 * module is neither on the runtime path nor listed here.
 */
export * from './agent/HierarchicalContextManager.ts';
export * from './agent/plugins/DynamicMicroPluginSynthesizer.ts';
export * from './agent/recovery/SelfHealingExecutionEngine.ts';
export * from './agent/swarm/MCCASwarmMesh.ts';
export * from './agent/swarm/WebRTCSwarmSignaler.ts';
export * from './agent/triage/JevReflexTriagePipeline.ts';

export * from './cli/TerminalController.ts';

export * from './learning/WebSearchRetriever.ts';
export * from './learning/bundle/SkillBundleManager.ts';
export * from './learning/mining/EnterpriseSOPMiner.ts';
export * from './learning/multimodal/DemonstrationRecorder.ts';
export * from './learning/proactive/ActiveExplorationPlanner.ts';
export * from './learning/proactive/ProactiveAppCartographer.ts';
export * from './learning/proactive/ProactivePlaybookVerifier.ts';
export * from './learning/proactive/ProactiveWorkflowSynthesizer.ts';
export * from './learning/recovery/BacktrackingManager.ts';
export * from './learning/storage/IUIWorldModelStorage.ts';
export * from './learning/storage/SQLiteWorldModelStorage.ts';

export * from './os/barriers/DeterministicEventBarrier.ts';
export * from './os/browser/CDPBrowserBridge.ts';
export * from './os/browser/HybridEngineRouter.ts';
export * from './os/clipboard/SyntheticClipboardBridge.ts';
export * from './os/hud/VisualHUDOverlay.ts';
export * from './os/motion/ContinuousMotionController.ts';
export * from './os/native/INativeOSBinding.ts';
export * from './os/native/NativeOSBridge.ts';
export * from './os/replay/SessionReplayer.ts';
export * from './os/throttle/AdaptiveRateLimiter.ts';
export * from './os/virtual/MultiSeatDesktopManager.ts';
export * from './os/virtual/MultiSeatWebBridge.ts';
export * from './os/window/FocusGuard.ts';

export * from './perception/AccessibilityTree.ts';
export * from './perception/UIElementAnalyzer.ts';
export * from './perception/accessibility/InProcessAccessibilitySpy.ts';
export * from './perception/audio/AcousticPerceptionMonitor.ts';
export * from './perception/audio/LoopbackWhisperBridge.ts';
export * from './perception/audio/NativeAudioLoopbackBridge.ts';
export * from './perception/differential/DiffOnlyGroundingCropper.ts';
export * from './perception/differential/DifferentialCaptureEngine.ts';
export * from './perception/foveated/FoveatedScreenCropper.ts';
export * from './perception/localization/MultilingualActionNormalizer.ts';
export * from './perception/ocr/EdgeDetectionSegmenter.ts';
export * from './perception/remote/RemoteStreamInterceptor.ts';
export * from './perception/streaming/DuplexVisualStreamingEngine.ts';
export * from './perception/verification/VisualVerificationAuditor.ts';
export * from './perception/viewport/AutonomousViewportScroller.ts';
export * from './perception/vlm/ClaudeVLMProvider.ts';
export * from './perception/vlm/IVLMProvider.ts';
export * from './perception/vlm/LocalOllamaVLMProvider.ts';
export * from './perception/vlm/OpenAIVLMProvider.ts';
export * from './perception/vlm/OpenRouterVLMProvider.ts';
export * from './perception/vlm/UniversalLLMProvider.ts';
export * from './perception/vlm/VLMErrors.ts';
export * from './perception/vlm/VLMProviderFactory.ts';

export * from './planner/SpeculativeActionPipeline.ts';

export * from './safety/attestation/ComplianceAttestor.ts';
export * from './safety/hitl/HumanTakeoverManager.ts';
export * from './safety/privilege/PrivilegedSystemDaemon.ts';
export * from './safety/telemetry/AgentTelemetryCollector.ts';
