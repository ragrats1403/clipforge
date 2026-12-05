import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { ClipRendersService } from "./clip-renders.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
@ApiTags("clip-renders")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class ClipRendersController {
  constructor(
    @Inject(ClipRendersService) private readonly service: ClipRendersService
  ) {}
  @Post("final-selection-sets/:id/renders") create(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.create(req.principal, id);
  }
  @Get("final-selection-sets/:id/renders") list(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.list(req.principal, id);
  }
  @Get("clip-render-sets/:id") get(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(req.principal, id);
  }
  @Get("clip-render-sets/:id/clips/:clipId/download") download(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("clipId", ParseUUIDPipe) clipId: string
  ) {
    return this.service.download(req.principal, id, clipId);
  }
}
