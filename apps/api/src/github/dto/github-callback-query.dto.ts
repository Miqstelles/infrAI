import { Transform } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Min } from "class-validator";

export class GitHubCallbackQueryDto {
  @IsString()
  code!: string;

  @IsString()
  state!: string;

  // OAuth issuer supplied by GitHub (RFC 9207). Older callbacks may omit it.
  @IsOptional()
  @IsIn(["https://github.com/login/oauth"])
  iss?: string;

  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsOptional()
  @IsInt()
  @Min(1)
  installation_id?: number;

  @IsOptional()
  @IsIn(["install", "update"])
  setup_action?: "install" | "update";
}
