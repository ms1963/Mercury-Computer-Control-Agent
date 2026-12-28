import type { TaskContext, SOPStep } from '../types/task.ts';
import { SOPSynthesizer } from '../learning/SOPSynthesizer.ts';

export class TaskPlanner {
  private synthesizer: SOPSynthesizer;

  constructor(synthesizer: SOPSynthesizer = new SOPSynthesizer()) {
    this.synthesizer = synthesizer;
  }

  public async plan(context: TaskContext): Promise<SOPStep[]> {
    const appName = context.goal.toLowerCase().includes('word') ? 'Microsoft Word' : 'Desktop Application';
    return await this.synthesizer.learnAndSynthesize(appName, context.goal);
  }
}
