CREATE TABLE "puzzles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"fen" varchar(100) NOT NULL,
	"solution" varchar(5) NOT NULL,
	"played" varchar(5) NOT NULL,
	"solution_cp" integer NOT NULL,
	"classification" varchar(10) NOT NULL,
	"source_label" varchar(80) NOT NULL,
	"source_game_id" varchar(12),
	"streak" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"solved_count" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "puzzles" ADD CONSTRAINT "puzzles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "puzzles_user_fen_unique" ON "puzzles" USING btree ("user_id","fen");--> statement-breakpoint
CREATE INDEX "puzzles_due_idx" ON "puzzles" USING btree ("user_id","due_at");