import type { UIStateNode } from '../UIStateGraph.ts';
import type { AppProfile } from '../AppProfiler.ts';

export interface StoredTransition {
  fromState: string;
  actionKey: string;
  toState: string;
  count: number;
}

export interface IUIWorldModelStorage {
  initialize(): Promise<void>;
  saveStateNode(node: UIStateNode): Promise<void>;
  getStateNode(stateId: string): Promise<UIStateNode | null>;
  recordTransition(fromState: string, actionKey: string, toState: string): Promise<void>;
  getTransitions(fromState: string): Promise<StoredTransition[]>;
  saveQValue(stateId: string, actionKey: string, qValue: number): Promise<void>;
  getQValues(stateId: string): Promise<Record<string, number>>;
  saveAppProfile(profile: AppProfile): Promise<void>;
  getAppProfile(appId: string): Promise<AppProfile | null>;
  close(): Promise<void>;
}
