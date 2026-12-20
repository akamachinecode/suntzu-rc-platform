import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AuthModule } from "./auth/auth.module.js";
import { BitGuard, TraceExceptionFilter } from "./common/trace.js";
import { CrewModule } from "./crew/crew.module.js";
import { DbModule } from "./db/db.module.js";
import { EventsModule } from "./events/events.module.js";
import { HealthController } from "./health/health.controller.js";
import { InboxModule } from "./inbox/inbox.module.js";
import { MembersModule } from "./members/members.module.js";
import { NewcomersModule } from "./newcomers/newcomers.module.js";
import { NotesModule } from "./notes/notes.module.js";
import { OrganiseModule } from "./organise/organise.module.js";
import { PlacesModule } from "./places/places.module.js";
import { SearchModule } from "./search/search.module.js";
import { SubmissionsModule } from "./submissions/submissions.module.js";

@Module({
  imports: [
    DbModule,
    AuthModule,
    NotesModule,
    EventsModule,
    MembersModule,
    CrewModule,
    InboxModule,
    PlacesModule,
    OrganiseModule,
    NewcomersModule,
    SubmissionsModule,
    SearchModule,
  ],
  controllers: [HealthController],
  providers: [
    // The first guard: it names each request's bit, so a request another guard refuses (AuthGuard,
    // in AuthModule) is logged with it. Nest runs the root module's guards before its imports'.
    { provide: APP_GUARD, useClass: BitGuard },
    { provide: APP_FILTER, useClass: TraceExceptionFilter },
  ],
})
export class AppModule {}
