import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { JobsService } from "./jobs.service.js";
import { CreateSyntheticJobDto } from "./jobs.dto.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";

@ApiTags("jobs")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller("jobs")
export class JobsController {
  constructor(private readonly jobs: JobsService) {}
  @Post("synthetic") create(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateSyntheticJobDto
  ) {
    return this.jobs.create(request.principal, {
      ...body,
      failOnce: body.failOnce ?? false
    });
  }
  @Get(":jobId") get(
    @Req() request: AuthenticatedRequest,
    @Param("jobId", ParseUUIDPipe) jobId: string
  ) {
    return this.jobs.get(request.principal, jobId);
  }
  @Get(":jobId/stages") stages(
    @Req() request: AuthenticatedRequest,
    @Param("jobId", ParseUUIDPipe) jobId: string
  ) {
    return this.jobs.stages(request.principal, jobId);
  }
  @Get(":jobId/artifacts") artifacts(
    @Req() request: AuthenticatedRequest,
    @Param("jobId", ParseUUIDPipe) jobId: string
  ) {
    return this.jobs.artifacts(request.principal, jobId);
  }
  @Get(":jobId/artifacts/:artifactId/download-url") signedUrl(
    @Req() request: AuthenticatedRequest,
    @Param("jobId", ParseUUIDPipe) jobId: string,
    @Param("artifactId", ParseUUIDPipe) artifactId: string
  ) {
    return this.jobs.signedUrl(request.principal, jobId, artifactId);
  }
  @Post(":jobId/cancel") cancel(
    @Req() request: AuthenticatedRequest,
    @Param("jobId", ParseUUIDPipe) jobId: string
  ) {
    return this.jobs.cancel(request.principal, jobId);
  }
  @Post(":jobId/retry") retry(
    @Req() request: AuthenticatedRequest,
    @Param("jobId", ParseUUIDPipe) jobId: string
  ) {
    return this.jobs.retry(request.principal, jobId);
  }
}
