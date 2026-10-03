import { Transform } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
  MaxLength,
} from "class-validator";

export class GitHubCallbackQueryDto {
  @ValidateIf((query: GitHubCallbackQueryDto) => !query.error)
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  error?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  error_description?: string;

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
