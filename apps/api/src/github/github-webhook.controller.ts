import {
  BadRequestException,
  Controller,
  Headers,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { GitHubConfig } from "./github.config.js";
import { GitHubWebhookService } from "./github-webhook.service.js";
import { verifyGitHubWebhookSignature } from "./verify-webhook-signature.js";

@Controller("integrations/github")
export class GitHubWebhookController {
  constructor(
    private readonly config: GitHubConfig,
    private readonly webhookService: GitHubWebhookService,
  ) {}

  @Post("webhook")
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers("x-hub-signature-256") signature: string | undefined,
    @Headers("x-github-delivery") deliveryId: string | undefined,
    @Headers("x-github-event") eventName: string | undefined,
  ) {
    const rawBody = request.rawBody;
    if (!rawBody) throw new BadRequestException("Raw webhook body is required");

    if (
      !verifyGitHubWebhookSignature(
        rawBody,
        signature,
        this.config.require("GITHUB_WEBHOOK_SECRET"),
      )
    ) {
      throw new UnauthorizedException("GitHub webhook signature is invalid");
    }

    if (!deliveryId || !eventName) {
      throw new BadRequestException(
        "GitHub delivery and event headers are required",
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw new BadRequestException("GitHub webhook body is not valid JSON");
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new BadRequestException("GitHub webhook payload must be an object");
    }

    return {
      accepted: true,
      ...(await this.webhookService.process(
        deliveryId,
        eventName,
        payload as Record<string, unknown>,
      )),
    };
  }
}
