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
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { SemanticRankingsService } from "./semantic-rankings.service.js";
@ApiTags("semantic-rankings")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class SemanticRankingsController {
  constructor(private readonly service: SemanticRankingsService) {}
  @Post("candidate-sets/:id/semantic-rankings") create(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.create(req.principal, id);
  }
  @Get("candidate-sets/:id/semantic-rankings") list(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.list(req.principal, id);
  }
  @Get("semantic-rankings/:id") get(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(req.principal, id);
  }
  @Get("semantic-rankings/:id/candidates") candidates(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("after", new DefaultValuePipe(0), ParseIntPipe) after: number,
    @Query("limit", new DefaultValuePipe(50), ParseIntPipe) limit: number
  ) {
    return this.service.candidates(req.principal, id, after, limit);
  }
}
