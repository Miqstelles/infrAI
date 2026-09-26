import { IsString, Matches } from "class-validator";

export class GitHubInstallStartQueryDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  state!: string;
}
