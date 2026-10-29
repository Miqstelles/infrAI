import { Controller, Get, Header } from "@nestjs/common";
import { DeploymentIdentity } from "./deployment-identity.js";

@Controller("deployments/oidc")
export class DeploymentIdentityController {
  constructor(private readonly identity: DeploymentIdentity) {}
  @Get(".well-known/openid-configuration")
  @Header("Cache-Control", "public, max-age=60")
  discovery() {
    return this.identity.discovery();
  }
  @Get("jwks.json") @Header("Cache-Control", "public, max-age=60") jwks() {
    return this.identity.jwks();
  }
}
