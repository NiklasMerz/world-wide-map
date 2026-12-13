export interface NodeInfo {
  label: string;
  type: 'spec' | 'group';
  url?: string;
  repo?: string;
  org?: string;
  groups?: string[];
  status?: string;
  /** maturity of the published version, e.g. \"Candidate Recommendation Draft\" */
  trStatus?: string;
  standing?: string;
  continent: number;
  country: number;
  features?: string[];
  at: [number, number];
  neighbors: string[];
  members?: string[];
  groupType?: 'wg' | 'ig' | 'cg' | 'body' | 'other';
  description?: string;
  participants?: number;
  curated?: boolean;
  /** published by a W3C body (TAG, Advisory Board), taken from the W3C API */
  bodyDocument?: boolean;
  github?: SpecActivity;
}
export interface SpecActivity {
  repo: string;
  commits: number;
  /** issues and pull requests updated in the window */
  issues: number;
  commitScope: 'repo' | 'path' | 'file' | 'remainder' | 'shared';
  issueScope: 'repo' | 'label' | 'remainder' | 'shared' | 'unattributed';
  paths?: string[];
  labels?: string[];
  mainSpec?: string;
}
export interface ActivityMeta {
  source: 'github' | 'references';
  since?: string;
  fetchedAt?: string;
  windowDays?: number;
}
export interface FeatureInfo {
  name: string;
  baseline: 'high' | 'low' | false;
  spec: string;
  description: string;
  at: [number, number];
}
export type NameSource = 'theme' | 'hub' | 'countries' | 'override';
export interface Continent {
  id: number;
  island: boolean;
  archipelago?: boolean;
  anchor: string;
  name: string;
  nameSource: NameSource;
  subtitle: string;
}
export interface Country {
  id: number;
  continent: number;
  anchor: string;
  name: string;
  nameSource: NameSource;
  subtitle: string;
}
export interface MapIndex {
  generated: string;
  activity?: ActivityMeta;
  continents: Continent[];
  countries: Country[];
  nodes: Record<string, NodeInfo>;
  features: Record<string, FeatureInfo>;
}

export async function loadIndex(base: string): Promise<MapIndex> {
  const res = await fetch(`${base}map/index.json`);
  return res.json();
}
