export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_NAME?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  notes: string;
  icon: string;
  color: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  shortcuts?: Shortcut[];
}

export interface Shortcut {
  id: string;
  project_id: string;
  title: string;
  url: string;
  category: string;
  description: string;
  favorite: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AccessIdentity {
  sub: string;
  email?: string;
  name?: string;
}
