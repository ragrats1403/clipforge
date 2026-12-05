import {
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { UsageService } from "./usage.service.js";
@ApiTags("usage")
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller("workspaces/:workspaceId/usage")
export class UsageController {
  constructor(@Inject(UsageService) private readonly usage: UsageService) {}
  @Get() get(
    @Req() r: AuthenticatedRequest,
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string
  ) {
    return this.usage.usage(r.principal, workspaceId);
  }
  @Get("periods") periods(
    @Req() r: AuthenticatedRequest,
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
    @Query("limit", new DefaultValuePipe(12), ParseIntPipe) limit: number
  ) {
    return this.usage.periods(r.principal, workspaceId, limit);
  }
}
