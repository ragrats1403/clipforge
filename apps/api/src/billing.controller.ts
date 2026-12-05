import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  RawBodyRequest,
  Req,
  UseGuards
} from "@nestjs/common";
import type { Request } from "express";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { BillingService } from "./billing.service.js";

@Controller("billing")
export class BillingController {
  constructor(
    @Inject(BillingService) private readonly billing: BillingService
  ) {}
  @Get("plans") plans() {
    return this.billing.catalog();
  }
  @UseGuards(DevAuthGuard) @Get("summary") summary(
    @Req() request: AuthenticatedRequest
  ) {
    return this.billing.summary(request.principal);
  }
  @UseGuards(DevAuthGuard) @Post("checkout") checkout(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown
  ) {
    return this.billing.checkout(request.principal, body);
  }
  @UseGuards(DevAuthGuard) @Post("trial/setup") trial(
    @Req() request: AuthenticatedRequest
  ) {
    return this.billing.trial(request.principal);
  }
  @UseGuards(DevAuthGuard) @Post("portal") portal(
    @Req() request: AuthenticatedRequest
  ) {
    return this.billing.portal(request.principal);
  }
  @Post("webhooks/stripe") webhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers("stripe-signature") signature?: string
  ) {
    return this.billing.webhook(request.rawBody ?? Buffer.alloc(0), signature);
  }
}
