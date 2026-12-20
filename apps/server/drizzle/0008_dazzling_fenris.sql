CREATE TABLE `oidc_identities` (
	`id` varchar(36) NOT NULL,
	`userId` varchar(24) NOT NULL,
	`issuer` varchar(191) NOT NULL,
	`sub` varchar(191) NOT NULL,
	`createdAt` int NOT NULL,
	`updatedAt` int NOT NULL,
	CONSTRAINT `oidc_identities_id` PRIMARY KEY(`id`),
	CONSTRAINT `oidc_identities_issuer_sub_uidx` UNIQUE(`issuer`,`sub`),
	CONSTRAINT `oidc_identities_user_issuer_uidx` UNIQUE(`userId`,`issuer`)
);
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `passwordHash` varchar(255);