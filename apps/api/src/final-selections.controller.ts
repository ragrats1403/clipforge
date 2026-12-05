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
import { FinalSelectionsService } from "./final-selections.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
@ApiTags("final-selections")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class FinalSelectionsController {
  constructor(private readonly service: FinalSelectionsService) {}
  @Post("semantic-rankings/:id/final-selections") create(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.create(req.principal, id);
  }
  @Get("semantic-rankings/:id/final-selections") list(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.list(req.principal, id);
  }
  @Get("final-selection-sets/:id") get(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(req.principal, id);
  }
  @Get("final-selection-sets/:id/clips") clips(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.clips(req.principal, id);
  }
}
