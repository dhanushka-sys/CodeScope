import type { Metadata } from "next";
import { GitHubConnection } from "./GitHubConnection";
import { githubLocalCliOrigin, githubOAuthConfig } from "../../../src/server/github-account";
import "./connection.css";

export const metadata: Metadata = { title: "GitHub connection · CodeScope" };

export default async function GitHubConnectionPage({ searchParams }: {
  searchParams: Promise<{ github?: string }>;
}) {
  return <GitHubConnection setupResult={(await searchParams).github}
    accountMethod={githubOAuthConfig() ? "oauth" : githubLocalCliOrigin() ? "local" : undefined} />;
}
