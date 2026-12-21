export interface SkillParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'path';
  description?: string;
  defaultValue?: string;
}

export interface SkillActionStep {
  stepNumber: number;
  actionType: 'click' | 'type' | 'shortcut' | 'wait' | 'scroll';
  targetSelector: string;
  parameterBinding?: string; // maps to parameter name
  staticValue?: string;
  expectedStateAfter?: string;
}

export interface LearnedSkill {
  id: string;
  name: string;
  appName: string;
  description: string;
  tags: string[];
  parameters: SkillParameter[];
  steps: SkillActionStep[];
  executionCount: number;
  successCount: number;
  confidence: number; // 0.0 to 1.0
  averageDurationMs: number;
  lastUsed: number;
}

export interface RawTraceItem {
  actionType: 'click' | 'type' | 'shortcut' | 'wait' | 'scroll';
  targetSelector: string;
  inputValue?: string;
  durationMs?: number;
}

/**
 * Incremental Skill Learner.
 * Generalizes raw user demonstrations and autonomous executions into reusable,
 * parameterized macro-skills that can be directly re-applied to new use cases.
 */
export class IncrementalSkillLearner {
  private skills: Map<string, LearnedSkill> = new Map();

  public registerSkill(skill: LearnedSkill): void {
    this.skills.set(skill.id, skill);
  }

  public getSkills(): LearnedSkill[] {
    return Array.from(this.skills.values());
  }

  public getSkill(id: string): LearnedSkill | undefined {
    return this.skills.get(id);
  }

  /**
   * Generalizes a raw sequence of actions into a parameterized, reusable skill.
   */
  public extractSkillFromTrace(
    appName: string,
    skillName: string,
    description: string,
    trace: RawTraceItem[],
    parameterBindings: Record<string, string> = {} // e.g. { "42001": "order_id" }
  ): LearnedSkill {
    const parameters: SkillParameter[] = [];
    const steps: SkillActionStep[] = [];

    // Derive parameter definitions
    for (const [val, paramName] of Object.entries(parameterBindings)) {
      parameters.push({
        name: paramName,
        type: 'string',
        defaultValue: val,
      });
    }

    // Convert trace to parameterized steps
    trace.forEach((item, index) => {
      let paramBinding: string | undefined = undefined;
      let staticVal = item.inputValue;

      if (item.inputValue) {
        for (const [val, paramName] of Object.entries(parameterBindings)) {
          if (item.inputValue.includes(val)) {
            paramBinding = paramName;
            break;
          }
        }
      }

      steps.push({
        stepNumber: index + 1,
        actionType: item.actionType,
        targetSelector: item.targetSelector,
        parameterBinding: paramBinding,
        staticValue: paramBinding ? undefined : staticVal,
      });
    });

    const skillId = `skill_${appName.toLowerCase().replace(/\s+/g, '_')}_${skillName.toLowerCase().replace(/\s+/g, '_')}`;
    const learnedSkill: LearnedSkill = {
      id: skillId,
      name: skillName,
      appName,
      description,
      tags: [appName.toLowerCase(), ...skillName.toLowerCase().split(/[_\s-]+/)],
      parameters,
      steps,
      executionCount: 1,
      successCount: 1,
      confidence: 0.75,
      averageDurationMs: trace.reduce((acc, t) => acc + (t.durationMs || 300), 0),
      lastUsed: Date.now(),
    };

    this.skills.set(skillId, learnedSkill);
    return learnedSkill;
  }

  /**
   * Matches a high-level intent against accumulated skills using keyword token overlap.
   */
  public findMatchingSkill(intent: string, appName?: string): LearnedSkill | null {
    const tokens = intent.toLowerCase().split(/[^a-z0-9]+/);
    let bestSkill: LearnedSkill | null = null;
    let highestScore = 0;

    for (const skill of this.skills.values()) {
      if (appName && skill.appName.toLowerCase() !== appName.toLowerCase()) {
        continue;
      }

      let matchCount = 0;
      for (const t of tokens) {
        if (skill.tags.includes(t) || skill.name.toLowerCase().includes(t) || skill.description.toLowerCase().includes(t)) {
          matchCount++;
        }
      }

      const score = (matchCount / Math.max(tokens.length, 1)) * skill.confidence;
      if (score > highestScore && score >= 0.25) {
        highestScore = score;
        bestSkill = skill;
      }
    }

    return bestSkill;
  }

  /**
   * Resolves skill steps with dynamic runtime parameters.
   */
  public resolveExecutionPlan(skill: LearnedSkill, runtimeParams: Record<string, string> = {}): Array<{
    actionType: string;
    targetSelector: string;
    value?: string;
  }> {
    return skill.steps.map(step => {
      let resolvedValue = step.staticValue;
      if (step.parameterBinding && runtimeParams[step.parameterBinding]) {
        resolvedValue = runtimeParams[step.parameterBinding];
      }
      return {
        actionType: step.actionType,
        targetSelector: step.targetSelector,
        value: resolvedValue,
      };
    });
  }

  /**
   * Increments empirical success metrics and updates confidence over time.
   */
  public recordExecutionOutcome(skillId: string, success: boolean, durationMs: number): void {
    const skill = this.skills.get(skillId);
    if (!skill) return;

    skill.executionCount++;
    if (success) {
      skill.successCount++;
      skill.confidence = Math.min(1.0, skill.confidence + 0.05);
    } else {
      skill.confidence = Math.max(0.1, skill.confidence - 0.15);
    }
    skill.averageDurationMs = Math.round((skill.averageDurationMs * 0.8) + (durationMs * 0.2));
    skill.lastUsed = Date.now();
  }

  public toJSON(): LearnedSkill[] {
    return this.getSkills();
  }

  public fromJSON(skills: LearnedSkill[]): void {
    this.skills.clear();
    for (const s of skills) this.skills.set(s.id, s);
  }
}
