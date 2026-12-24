export * from './types/action.ts';
export * from './types/perception.ts';
export * from './types/task.ts';

export * from './os/IOSController.ts';
export * from './os/BaseOSController.ts';
export * from './os/WindowsController.ts';
export * from './os/MacOSController.ts';
export * from './os/LinuxController.ts';
export * from './os/VirtualOSController.ts';

export * from './workers/WorkerTask.ts';
export * from './workers/WorkerPool.ts';
export * from './workers/PerceptionWorker.ts';

export * from './perception/ScreenCapturer.ts';
export * from './perception/VisualGrounder.ts';
export * from './perception/AccessibilityTree.ts';

export * from './safety/ActionValidator.ts';
export * from './safety/EmergencyKillSwitch.ts';
export * from './safety/AuditLogger.ts';

export * from './learning/WebSearchRetriever.ts';

export * from './cli/TerminalController.ts';

export * from './orchestrator/ExecutionLoop.ts';

export * from './integration/MercuryProtocol.ts';
export * from './integration/MercuryAgentClient.ts';
export * from './learning/AppProfiler.ts';
export * from './learning/UIStateGraph.ts';
export * from './learning/ReinforcementLearningEngine.ts';
export * from './perception/UIElementAnalyzer.ts';

// Enterprise Hardening: Multi-Monitor, Native Bindings, and World Model Storage
export * from './os/display/DisplayManager.ts';
export * from './os/native/INativeOSBinding.ts';
export * from './os/native/NativeOSBridge.ts';
export * from './perception/vlm/IVLMProvider.ts';
export * from './perception/vlm/ClaudeVLMProvider.ts';
export * from './perception/vlm/OpenAIVLMProvider.ts';
export * from './perception/vlm/LocalOllamaVLMProvider.ts';
export * from './perception/vlm/VLMProviderFactory.ts';
export * from './learning/storage/IUIWorldModelStorage.ts';
export * from './learning/storage/SQLiteWorldModelStorage.ts';
export * from './perception/ocr/IOCREngine.ts';
export * from './perception/ocr/EdgeDetectionSegmenter.ts';
export * from './perception/ocr/TesseractOCRFallback.ts';

// Enterprise Hardening: HITL, UI Settle, Vault, Recovery, CDP, and HUD
export * from './safety/hitl/HumanTakeoverManager.ts';
export * from './perception/motion/UISettleDetector.ts';
export * from './safety/vault/CredentialVault.ts';
export * from './safety/vault/PIIRedactor.ts';
export * from './learning/recovery/BacktrackingManager.ts';
export * from './os/hud/VisualHUDOverlay.ts';
export * from './os/browser/CDPBrowserBridge.ts';
export * from './os/browser/HybridEngineRouter.ts';

// Multimodal Ingestion: Video Demos, Demonstration Recorder (LfD), and Doc RAG
export * from './learning/multimodal/VideoDemoLearner.ts';
export * from './learning/multimodal/DemonstrationRecorder.ts';
export * from './learning/multimodal/DocRAGRetriever.ts';
export * from './learning/embeddings/EmbeddingProvider.ts';

// Observational Learning & Unified Agent Facade
export * from './learning/observation/ObservationalLearningEngine.ts';
export * from './agent/MCCAAgent.ts';

// Fast Persistent Memory Store (Learn, Remember, Forget, Delete)
export * from './learning/storage/FastPersistentMemoryStore.ts';

// OpenRouter Multi-Model Gateway
export * from './perception/vlm/OpenRouterVLMProvider.ts';

// Enhanced Capabilities: A11y Fast-Path, Foveated Cropper, Continuous Motion & Hierarchical Context
export * from './perception/accessibility/AccessibilityGrounder.ts';
export * from './perception/foveated/FoveatedScreenCropper.ts';
export * from './os/motion/ContinuousMotionController.ts';
export * from './agent/HierarchicalContextManager.ts';

// V2 Enterprise Enhancements: Pipelining, Differential Capture, Barriers, Clipboard IPC, FocusGuard, Viewport
export * from './planner/SpeculativeActionPipeline.ts';
export * from './perception/differential/DifferentialCaptureEngine.ts';
export * from './os/barriers/DeterministicEventBarrier.ts';
export * from './os/clipboard/SyntheticClipboardBridge.ts';
export * from './os/window/FocusGuard.ts';
export * from './perception/viewport/AutonomousViewportScroller.ts';

// Enterprise Quality & Functionality Measures
export * from './agent/recovery/SelfHealingExecutionEngine.ts';
export * from './os/throttle/AdaptiveRateLimiter.ts';
export * from './perception/localization/MultilingualActionNormalizer.ts';
export * from './perception/verification/VisualVerificationAuditor.ts';
export * from './safety/telemetry/AgentTelemetryCollector.ts';

// Active & Proactive Learning Engine
export * from './learning/proactive/ProactiveAppCartographer.ts';
export * from './learning/proactive/ActiveExplorationPlanner.ts';
export * from './learning/proactive/ProactiveWorkflowSynthesizer.ts';
export * from './learning/proactive/ProactivePlaybookVerifier.ts';

// Duplex Conversational Voice Interface
export * from './voice/SpeechToTextEngine.ts';
export * from './voice/TextToSpeechEngine.ts';
export * from './voice/ConversationalVoiceBridge.ts';

// Lifelong Incremental Learning & Knowledge Accumulation
export * from './learning/ApplicationKnowledgeGraph.ts';
export * from './learning/IncrementalSkillLearner.ts';
export * from './learning/LifelongKnowledgeEngine.ts';

// Operator Feedback & Preference Reinforcement (RLHF)
export * from './learning/StrategyFeedbackEngine.ts';

// Interactive Demonstration Mode (Record, Pause, Resume, Stop, Clarify)
export * from './learning/multimodal/InteractiveUserDemoRecorder.ts';

// Enterprise Safety & Security Guardrails: Danger Detection, User Approval, PII Redaction & Injections
export * from './safety/guardrails/PIIScanner.ts';
export * from './safety/guardrails/InjectionDetector.ts';
export * from './safety/guardrails/RiskClassifier.ts';
export * from './safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';

// Library / experimental modules (not wired into the default runtime): duplex streaming, swarm mesh over HTTP,
// in-process accessibility spy, video SOP mining, micro-plugins (node:vm, not a security sandbox), audio monitor,
// Ed25519 compliance attestation (not zero-knowledge)
export * from './perception/streaming/DuplexVisualStreamingEngine.ts';
export * from './agent/swarm/MCCASwarmMesh.ts';
export * from './perception/accessibility/InProcessAccessibilitySpy.ts';
export * from './learning/mining/EnterpriseSOPMiner.ts';
export * from './agent/plugins/DynamicMicroPluginSynthesizer.ts';
export * from './perception/audio/AcousticPerceptionMonitor.ts';
export * from './safety/attestation/ComplianceAttestor.ts';

// Advanced Frontiers: Loopback Audio, Privilege Daemon, Remote VDI Interceptor, WebRTC Mesh, Snark Circuit Exporter, Multi-Seat Desktop
export * from './perception/audio/NativeAudioLoopbackBridge.ts';
export * from './safety/privilege/PrivilegedSystemDaemon.ts';
export * from './perception/remote/RemoteStreamInterceptor.ts';
export * from './agent/swarm/WebRTCSwarmSignaler.ts';
export * from './os/virtual/MultiSeatDesktopManager.ts';

// Four Major Enhancements: Loopback-Whisper Bridge, MultiSeat Web Bridge, Jev Reflex Triage
export * from './perception/audio/LoopbackWhisperBridge.ts';
export * from './os/virtual/MultiSeatWebBridge.ts';
export * from './agent/triage/JevReflexTriagePipeline.ts';

// Internationalization (i18n) Engine & Locales (EN, DE)
export * from './i18n/I18nEngine.ts';
export * from './i18n/locales/en.ts';
export * from './i18n/locales/de.ts';

// Universal LLM/VLM Provider (OpenRouter, Abacus.AI, OpenAI, Anthropic, Meta, Google, Grok, LMStudio, Ollama, mlx, vLLM)
export * from './perception/vlm/UniversalLLMProvider.ts';
export * from './perception/vlm/VLMErrors.ts';
export * from './config/ProviderPresets.ts';

// Fast Setup Wizard & Global Configuration Manager
export * from './cli/SetupWizard.ts';

// Names declared in more than one module: export the canonical definitions explicitly.
export type { IVLMProvider } from './perception/VisualGrounder.ts';
export type { WindowInfo } from './types/perception.ts';
export type { SOPStep } from './types/task.ts';
