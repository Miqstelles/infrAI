import { Transform } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Min } from "class-validator";

export class GitHubCallbackQueryDto {
  @IsString()
  code!: string;

  @IsString()
  state!: string;

  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsOptional()
  @IsInt()
  @Min(1)
  installation_id?: number;

  @IsOptional()
  @IsIn(["install", "update"])
  setup_action?: "install" | "update";
}
