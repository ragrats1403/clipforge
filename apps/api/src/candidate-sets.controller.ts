import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { CandidateSetsService } from "./candidate-sets.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";

@ApiTags("candidate-sets")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class CandidateSetsController {
  constructor(private readonly service: CandidateSetsService) {}
  @Post("transcripts/:transcriptId/candidate-sets") create(
    @Req() req: AuthenticatedRequest,
    @Param("transcriptId", ParseUUIDPipe) id: string
  ) {
    return this.service.create(req.principal, id);
  }
  @Get("transcripts/:transcriptId/candidate-sets") list(
    @Req() req: AuthenticatedRequest,
    @Param("transcriptId", ParseUUIDPipe) id: string
  ) {
    return this.service.list(req.principal, id);
  }
  @Get("candidate-sets/:id") get(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(req.principal, id);
  }
  @Get("candidate-sets/:id/candidates") candidates(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("after", new DefaultValuePipe(0), ParseIntPipe) after: number,
    @Query("limit", new DefaultValuePipe(50), ParseIntPipe) limit: number
  ) {
    return this.service.candidates(req.principal, id, after, limit);
  }
}
