import { IsString, IsUUID, Matches } from "class-validator";

export class ConnectRepositoryDto {
  @IsUUID()
  installationId!: string;

  @IsString()
  @Matches(/^\d+$/)
  repositoryId!: string;
}
