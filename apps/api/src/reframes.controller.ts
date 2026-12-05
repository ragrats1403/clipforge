import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { ReframesService } from "./reframes.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
@ApiTags("reframe-plans")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class ReframesController {
  constructor(private readonly service: ReframesService) {}
  @Post("rendered-clips/:clipId/reframe-plans") create(
    @Req() r: AuthenticatedRequest,
    @Param("clipId", ParseUUIDPipe) id: string
  ) {
    return this.service.create(r.principal, id);
  }
  @Get("rendered-clips/:clipId/reframe-plans") list(
    @Req() r: AuthenticatedRequest,
    @Param("clipId", ParseUUIDPipe) id: string
  ) {
    return this.service.list(r.principal, id);
  }
  @Get("reframe-plans/:id") get(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(r.principal, id);
  }
  @Get("reframe-plans/:id/keyframes") keyframes(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.keyframes(r.principal, id);
  }
}
