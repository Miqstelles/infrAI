import {
  Injectable,
  ServiceUnavailableException,
  ConflictException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  createPrivateKey,
  createPublicKey,
  createHash,
  randomUUID,
} from "node:crypto";
import { SignJWT } from "jose";

export const DEPLOYMENT_AUDIENCE = "infrai-aws-deployments";
export const deploymentSubject = (connection: {
  id: string;
  projectId: string;
}) => `infrai:project:${connection.projectId}:connection:${connection.id}`;

/** A workload identity issuer. Public endpoints expose only discovery/JWKS;
 * tokens are issued internally after checking the project's ownership. */
@Injectable()
export class DeploymentIdentity {
  private cached?: ReturnType<DeploymentIdentity["load"]>;
  constructor(private readonly config: ConfigService) {}
  private load() {
    try {
      const issuer = (
        this.config.get<string>("DEPLOYMENT_OIDC_ISSUER") ?? ""
      ).replace(/\/+$/, "");
      const url = new URL(issuer);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.port ||
        issuer.length > 255 ||
        url.pathname !== "/v1/deployments/oidc"
      )
        throw new Error("Invalid issuer");
      const pem = Buffer.from(
        this.config.get<string>("DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64") ?? "",
        "base64",
      ).toString("utf8");
      const key = createPrivateKey(pem);
      if (
        key.asymmetricKeyType !== "rsa" ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      )
        throw new Error("Invalid key");
      const jwk = createPublicKey(key).export({ format: "jwk" });
      const kid = createHash("sha256")
        .update(JSON.stringify({ e: jwk.e, kty: jwk.kty, n: jwk.n }))
        .digest("base64url");
      const publicKey = {
        kty: "RSA",
        n: jwk.n!,
        e: jwk.e!,
        use: "sig",
        alg: "RS256",
        kid,
      };
      return { issuer, key, kid, publicKey };
    } catch {
      throw new ServiceUnavailableException(
        "Configure o emissor OIDC HTTPS e a chave de assinatura RSA do infrAI para conectar contas AWS.",
      );
    }
  }
  settings() {
    return (this.cached ??= this.load());
  }
  discovery() {
    const { issuer } = this.settings();
    return {
      issuer,
      jwks_uri: `${issuer}/jwks.json`,
      response_types_supported: ["id_token"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      claims_supported: ["iss", "sub", "aud", "iat", "exp"],
    };
  }
  jwks() {
    return { keys: [this.settings().publicKey] };
  }
  async token(connection: {
    id: string;
    projectId: string;
    oidcIssuer: string | null;
  }) {
    const { issuer, key, kid } = this.settings();
    if (connection.oidcIssuer !== issuer)
      throw new ConflictException(
        "Atualize a autorização OIDC desta conexão AWS e verifique o acesso novamente.",
      );
    return new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
      .setIssuer(issuer)
      .setAudience(DEPLOYMENT_AUDIENCE)
      .setSubject(deploymentSubject(connection))
      .setIssuedAt()
      .setExpirationTime("2m")
      .setJti(randomUUID())
      .sign(key);
  }
}
