import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { TemplateMatchingGrounder } from '../src/perception/template/TemplateMatchingGrounder.ts';
import { encodePng, type RgbaImage } from '../src/perception/image/PngCodec.ts';
import { DiffOnlyGroundingCropper } from '../src/perception/differential/DiffOnlyGroundingCropper.ts';
import { ApplicationKnowledgeGraph } from '../src/learning/ApplicationKnowledgeGraph.ts';
import { SkillBundleManager } from '../src/learning/bundle/SkillBundleManager.ts';
import { SessionTraceRecorder, SessionTraceReplayer } from '../src/os/replay/SessionReplayer.ts';
import { VirtualOSController } from '../src/os/VirtualOSController.ts';
import { PrometheusMetricsExporter } from '../src/safety/telemetry/PrometheusMetricsExporter.ts';

describe('Strategic Enhancements Suite', () => {

  describe('TemplateMatchingGrounder', () => {
    // Builds a 200x120 grey "screen" with a distinctive 24x24 icon at (130, 60)
    const icon = (): RgbaImage => {
      const data = Buffer.alloc(24 * 24 * 4);
      for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
        const p = (y * 24 + x) * 4;
        const v = (x + y) % 6 < 3 ? 20 : 230;
        data[p] = v; data[p + 1] = 60; data[p + 2] = 255 - v; data[p + 3] = 255;
      }
      return { width: 24, height: 24, data };
    };
    const screen = (): Buffer => {
      const w = 200, h = 120, data = Buffer.alloc(w * h * 4, 128);
      const ic = icon();
      for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
        ic.data.copy(data, ((60 + y) * w + 130 + x) * 4, (y * 24 + x) * 4, (y * 24 + x) * 4 + 4);
      }
      return encodePng({ width: w, height: h, data });
    };

    it('locates a registered icon in a real PNG screenshot by pixel matching', () => {
      const grounder = new TemplateMatchingGrounder();
      grounder.registerTemplate({
        id: 'special-floppy-btn',
        name: 'Custom Floppy Button',
        aliases: ['special_floppy_disk', 'blue floppy disk'],
        category: 'action',
        width: 24,
        height: 24,
        image: encodePng(icon()),
      });

      const match = grounder.match('special_floppy_disk', { screenshot: screen() });
      assert.equal(match.found, true);
      assert.equal(match.templateId, 'special-floppy-btn');
      assert.equal(match.method, 'pixel_template');
      assert.ok(match.confidence >= 0.99);
      assert.deepEqual(match.box, { xmin: 130, ymin: 60, xmax: 154, ymax: 84 });
      assert.equal(match.clickPoint?.x, 142);
      assert.equal(match.clickPoint?.y, 72);
    });

    it('has no built-in templates and never invents a position', () => {
      const grounder = new TemplateMatchingGrounder();
      assert.equal(grounder.getTemplates().length, 0);
      const match = grounder.match('close window', { screenshot: screen() });
      assert.equal(match.found, false);
    });

    it('returns found: false without a screenshot or when the icon is not visible', () => {
      const grounder = new TemplateMatchingGrounder();
      grounder.registerTemplate({ id: 't', name: 'T', aliases: ['thing'], category: 'action', width: 24, height: 24, image: encodePng(icon()) });
      assert.equal(grounder.match('thing').found, false);
      const blank = encodePng({ width: 100, height: 100, data: Buffer.alloc(100 * 100 * 4, 128) });
      const m = grounder.match('thing', { screenshot: blank });
      assert.equal(m.found, false);
      assert.equal(m.confidence, 0);
    });
  });

  describe('DiffOnlyGroundingCropper', () => {
    it('computes dirty cropped regions with padding and translates local coordinates', () => {
      const cropper = new DiffOnlyGroundingCropper(10);
      const dirtyBox = { xmin: 200, ymin: 300, xmax: 320, ymax: 420 };

      const cropRegion = cropper.calculateCroppedRegion(1920, 1080, dirtyBox);
      assert.equal(cropRegion.offsetX, 190); // 200 - 10
      assert.equal(cropRegion.offsetY, 290); // 300 - 10
      assert.equal(cropRegion.width, 140);   // (320 + 10) - (200 - 10)
      assert.equal(cropRegion.height, 140);  // (420 + 10) - (300 - 10)
      assert.ok(cropRegion.pixelReductionRatio > 0.95); // >95% bandwidth saved

      // Translate local point (15, 25) inside cropped region back to global coordinates
      const globalPoint = cropper.translateToGlobal({ x: 15, y: 25 }, cropRegion);
      assert.equal(globalPoint.x, 205);
      assert.equal(globalPoint.y, 315);
    });

    it('returns full screen box when no dirty box is provided', () => {
      const cropper = new DiffOnlyGroundingCropper();
      const cropRegion = cropper.calculateCroppedRegion(1920, 1080);
      assert.equal(cropRegion.offsetX, 0);
      assert.equal(cropRegion.offsetY, 0);
      assert.equal(cropRegion.width, 1920);
      assert.equal(cropRegion.height, 1080);
      assert.equal(cropRegion.pixelReductionRatio, 0);
    });
  });

  describe('ApplicationKnowledgeGraph Visual Exporters', () => {
    it('exports recorded graph state and transitions to Mermaid format', () => {
      const graph = new ApplicationKnowledgeGraph();
      const nodeA = graph.recordState('SAP', 'MainDashboard');
      const nodeB = graph.recordState('SAP', 'PurchaseOrderForm');
      graph.recordTransition(nodeA.id, nodeB.id, 'Click Create PO');

      const mermaid = graph.toMermaid();
      assert.ok(mermaid.startsWith('graph TD'));
      assert.ok(mermaid.includes('SAP: MainDashboard'));
      assert.ok(mermaid.includes('SAP: PurchaseOrderForm'));
      assert.ok(mermaid.includes('Click Create PO'));
    });

    it('exports graph to Graphviz DOT format', () => {
      const graph = new ApplicationKnowledgeGraph();
      const nodeA = graph.recordState('Excel', 'Sheet1');
      const nodeB = graph.recordState('Excel', 'FormatCellsDialog');
      graph.recordTransition(nodeA.id, nodeB.id, 'Right Click Format');

      const dot = graph.toGraphvizDOT();
      assert.ok(dot.startsWith('digraph ApplicationKnowledgeGraph {'));
      assert.ok(dot.includes('Excel'));
      assert.ok(dot.includes('Sheet1'));
      assert.ok(dot.includes('Right Click Format'));
    });

    it('exports graph to Cytoscape JSON structure', () => {
      const graph = new ApplicationKnowledgeGraph();
      const nodeA = graph.recordState('ERP', 'Overview');
      const cyto = graph.toCytoscapeJSON();

      assert.ok(Array.isArray(cyto.elements.nodes));
      assert.equal(cyto.elements.nodes.length, 1);
      assert.equal(cyto.elements.nodes[0].data.id, nodeA.id);
      assert.equal(cyto.elements.nodes[0].data.label, 'ERP - Overview');
    });
  });

  describe('SkillBundleManager', () => {
    it('creates, serializes, checksums, and imports .mcca-skill bundles', () => {
      const manager = new SkillBundleManager();
      const mockSkills: any[] = [
        {
          id: 'skill-sap-po',
          name: 'Create Purchase Order',
          description: 'Automated PO creation',
          targetApp: 'SAP GUI',
          confidence: 0.95,
          actions: [{ type: 'click', targetName: 'Create Button' }],
          preconditions: [],
          expectedPostconditions: [],
        },
      ];
      const mockSOPSteps: any[] = [
        {
          stepNumber: 1,
          description: 'Click Create PO button in toolbar',
          actionPrimitive: { type: 'mouse_click', x: 250, y: 120 },
        },
      ];

      const bundle = manager.createBundle(
        {
          name: 'SAP Order Automation',
          targetApp: 'SAP GUI',
          description: 'Enterprise workflow for automated PO generation',
          version: '1.2.0',
          author: 'Automation Team',
        },
        mockSkills,
        mockSOPSteps
      );

      assert.equal(bundle.manifest.name, 'SAP Order Automation');
      assert.equal(bundle.manifest.targetApp, 'SAP GUI');
      assert.equal(bundle.skills.length, 1);
      assert.ok(bundle.manifest.checksum.length > 0);

      const serialized = manager.serializeBundle(bundle);
      assert.ok(serialized.includes('SAP Order Automation'));

      const imported = manager.importBundle(serialized);
      assert.equal(imported.success, true);
      assert.equal(imported.importedSkillsCount, 1);
      assert.equal(imported.importedStepsCount, 1);
    });

    it('detects checksum tampering upon bundle import', () => {
      const manager = new SkillBundleManager();
      const bundle = manager.createBundle(
        {
          name: 'Tampered Test',
          targetApp: 'TestApp',
          description: 'Testing tamper resistance',
        },
        [],
        []
      );

      bundle.manifest.checksum = 'tampered-sha256-invalid';
      const serialized = JSON.stringify(bundle);

      const result = manager.importBundle(serialized);
      assert.equal(result.success, false);
      assert.ok(result.message.includes('Checksum mismatch'));
    });
  });

  describe('SessionTraceRecorder & Replayer', () => {
    it('records and replays events against VirtualOSController', async () => {
      const recorder = new SessionTraceRecorder();
      recorder.startRecording('Regression Test Session');

      recorder.recordEvent({ type: 'mouse_move', x: 300, y: 400 });
      recorder.recordEvent({ type: 'click', x: 300, y: 400, button: 'left' });
      recorder.recordEvent({ type: 'type_text', text: 'MCCA Enterprise Automated Input' });
      recorder.recordEvent({ type: 'hotkey', key: 's', modifiers: ['Ctrl'] });

      const trace = recorder.stopRecording();
      assert.equal(trace.sessionName, 'Regression Test Session');
      assert.equal(trace.events.length, 4);

      const virtualOS = new VirtualOSController();
      await virtualOS.initialize();

      const replayer = new SessionTraceReplayer();
      const report = await replayer.replay(trace, virtualOS);

      assert.equal(report.success, true);
      assert.equal(report.executedEvents, 4);
      assert.equal(report.driftedEvents, 0);

      // Verify that virtual OS cursor position was updated
      assert.equal(virtualOS.currentMousePosition.x, 300);
      assert.equal(virtualOS.currentMousePosition.y, 400);
    });
  });

  describe('PrometheusMetricsExporter', () => {
    it('collects metrics and formats Prometheus exposition output', () => {
      const exporter = new PrometheusMetricsExporter();
      exporter.incrementCounter('mcca_tasks_total', { status: 'success' }, 5);
      exporter.incrementCounter('mcca_action_count_total', { type: 'click' }, 24);
      exporter.setGauge('mcca_grounding_confidence', 0.96);

      const output = exporter.generatePrometheusText();
      assert.ok(output.includes('# HELP mcca_tasks_total'));
      assert.ok(output.includes('# TYPE mcca_tasks_total counter'));
      assert.ok(output.includes('mcca_tasks_total{status="success"} 5'));
      assert.ok(output.includes('mcca_action_count_total{type="click"} 24'));
      assert.ok(output.includes('mcca_grounding_confidence 0.96'));
    });

    it('manages OpenTelemetry spans and exports standard OTLP JSON', () => {
      const exporter = new PrometheusMetricsExporter();
      const spanId = exporter.startSpan('vlm_grounding_inference', { model: 'claude-3-7-sonnet' });

      assert.ok(spanId.length > 0);
      const span = exporter.endSpan(spanId, 'OK');
      assert.ok(span !== undefined);
      assert.equal(span.status.code, 'OK');
      assert.ok(span.durationMs !== undefined);

      const otlp = exporter.exportOTLPJson() as any;
      assert.ok(otlp.resourceSpans);
      assert.equal(otlp.resourceSpans[0].scopeSpans[0].spans.length, 1);
      assert.equal(otlp.resourceSpans[0].scopeSpans[0].spans[0].name, 'vlm_grounding_inference');
    });
  });

});
