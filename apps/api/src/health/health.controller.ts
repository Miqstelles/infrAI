import { Controller, Get } from "@nestjs/common";

@Controller("health")
export class HealthController {
  @Get()
  getHealth(): { status: "ok"; service: "infrai-api" } {
    return {
      status: "ok",
      service: "infrai-api",
    };
  }
}
