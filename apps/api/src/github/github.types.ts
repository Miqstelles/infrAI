export type GitHubInstallation = Readonly<{
  id: number;
  account: Readonly<{
    id: number;
    login: string;
    type: "User" | "Organization";
  }>;
  repository_selection: "all" | "selected";
  permissions: Readonly<Record<string, string>>;
  created_at: string;
  suspended_at: string | null;
}>;

export type GitHubRepository = Readonly<{
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  archived: boolean;
  default_branch: string;
  owner: Readonly<{
    login: string;
  }>;
}>;

export type GitHubOAuthToken = Readonly<{
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope: string;
  token_type: string;
}>;
