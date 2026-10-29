-- Accounts made before email confirmation existed were added by an admin or are the install's owner. Confirm
-- them, so nobody is locked out now that an unconfirmed account can't sign in.
UPDATE "users" SET "email_verified" = true WHERE "email_verified" = false;
