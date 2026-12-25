export * from './types/action.ts';
export * from './types/perception.ts';
export * from './types/task.ts';

export * from './os/IOSController.ts';
export * from './os/BaseOSController.ts';
export * from './os/WindowsController.ts';
export * from './os/MacOSController.ts';
export * from './os/LinuxController.ts';
export * from './os/WaylandController.ts';
export * from './os/VirtualOSController.ts';

export * from './workers/WorkerTask.ts';
export * from './workers/WorkerPool.ts';
export * from './workers/PerceptionWorker.ts';

export * from './perception/ScreenCapturer.ts';
export * from './perception/VisualGrounder.ts';

export * from './safety/ActionValidator.ts';
export * from './safety/EmergencyKillSwitch.ts';
export * from './safety/AuditLogger.ts';

export * from './orchestrator/ExecutionLoop.ts';

// On-Screen Guidance: MCCA highlights each step, the user performs it (never sends input)
export * from './guide/GuidanceLoop.ts';
export * from './guide/GuidancePlanner.ts';
export * from './guide/GuidanceGeometry.ts';
export * from './guide/ScreenChangeDetector.ts';
export * from './guide/ReadOnlyOSController.ts';
export * from './guide/overlay/GuidanceOverlay.ts';

export * from './integration/MercuryProtocol.ts';
export * from './integration/MercuryAgentClient.ts';
export * from './learning/AppProfiler.ts';
export * from './learning/UIStateGraph.ts';
export * from './learning/ReinforcementLearningEngine.ts';

// Enterprise Hardening: Multi-Monitor, Native Bindings, and World Model Storage
export * from './os/display/DisplayManager.ts';
export * from './perception/ocr/IOCREngine.ts';
export * from './perception/ocr/TesseractOCRFallback.ts';

// Enterprise Hardening: HITL, UI Settle, Vault, Recovery, CDP, and HUD
export * from './perception/motion/UISettleDetector.ts';
export * from './safety/vault/CredentialVault.ts';
export * from './safety/vault/PIIRedactor.ts';
export * from './safety/vault/ScreenshotRedactor.ts';

// Multimodal Ingestion: Video Demos, Demonstration Recorder (LfD), and Doc RAG
export * from './learning/multimodal/VideoDemoLearner.ts';
export * from './learning/multimodal/DocRAGRetriever.ts';
export * from './learning/embeddings/EmbeddingProvider.ts';

// Observational Learning & Unified Agent Facade
export * from './learning/observation/ObservationalLearningEngine.ts';
export * from './agent/MCCAAgent.ts';

// Fast Persistent Memory Store (Learn, Remember, Forget, Delete)
export * from './learning/storage/FastPersistentMemoryStore.ts';

// Enhanced Capabilities: A11y Fast-Path, Foveated Cropper, Continuous Motion & Hierarchical Context
export * from './perception/accessibility/AccessibilityGrounder.ts';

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

// Internationalization (i18n) Engine & Locales (EN, DE)
export * from './i18n/I18nEngine.ts';
export * from './i18n/locales/en.ts';
export * from './i18n/locales/de.ts';

// Universal LLM/VLM Provider (OpenRouter, Abacus.AI, OpenAI, Anthropic, Meta, Google, Grok, LMStudio, Ollama, mlx, vLLM)
export * from './config/ProviderPresets.ts';

// Fast Setup Wizard & Global Configuration Manager
export * from './cli/SetupWizard.ts';

// Names declared in more than one module: export the canonical definitions explicitly.
export type { IVLMProvider } from './perception/VisualGrounder.ts';
export type { WindowInfo } from './types/perception.ts';
export type { SOPStep } from './types/task.ts';

// Experimental modules: library-only, not used by the mcca CLI, shell, web console or MCP server (see src/experimental.ts).
export * from './experimental.ts';
