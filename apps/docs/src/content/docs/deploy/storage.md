---
title: File storage
description: Keep photos and files on the server's disk, or in Cloudflare R2, Amazon S3, Backblaze B2, Hetzner or DigitalOcean storage.
---

Product photos, chat attachments, logos and the assistant's files go to the server's disk by default, in `~/harbor/data/uploads`. That's fine for most shops.

Use a storage bucket instead when:

- the server's disk is small, or photos are piling up,
- your host wipes the disk on each deploy,
- you want files to survive the server.

The bucket stays private. Harbor serves files at the same `/uploads/...` links either way, so switching later keeps every saved link working.

## Set it up

Four settings in `~/harbor/.env`, all or none:

```bash
S3_ENDPOINT=https://<the provider's endpoint>
S3_BUCKET=harbor-files
S3_ACCESS_KEY_ID=<key id>
S3_SECRET_ACCESS_KEY=<secret>
S3_REGION=auto            # only where the provider needs one
```

Apply, then check **File storage** is green in **Settings → System**. It writes and deletes a small file to test.

```bash
cd ~/harbor && docker compose up -d
```

Make a key that can only reach this one bucket, so a leaked key can't touch anything else.

## Pick a provider

| Provider | `S3_ENDPOINT` | `S3_REGION` | Free |
| --- | --- | --- | --- |
| **Cloudflare R2** | `https://<account id>.r2.cloudflarestorage.com` | `auto` | 10 GB, and downloads are always free |
| **Amazon S3** | `https://s3.<region>.amazonaws.com` | The bucket's region, e.g. `us-east-1` | Pay as you go |
| **Backblaze B2** | `https://s3.<region>.backblazeb2.com` | The part in the endpoint, e.g. `us-west-004` | 10 GB |
| **Hetzner Object Storage** | `https://<location>.your-objectstorage.com`, e.g. `fsn1` | The location, e.g. `fsn1` | Paid, from about €6.49 a month for 1 TB |
| **DigitalOcean Spaces** | `https://<region>.digitaloceanspaces.com`, e.g. `nyc3` | `us-east-1` | Paid |

### Cloudflare R2

1. In the Cloudflare dashboard, **R2 Object Storage → Create bucket**.
2. **R2 Object Storage → Manage API tokens → Create Account API token**. Set **Permissions** to **Object Read & Write**, and limit it to your bucket.
3. Copy the **Access Key ID** and **Secret Access Key**: they're shown once. The endpoint is on the same page.

### Amazon S3

1. Create a bucket. Keep **Block all public access** on.
2. In IAM, create a user with only this policy, then an access key for it:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], "Resource": "arn:aws:s3:::harbor-files/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::harbor-files" }
  ]
}
```

### Backblaze B2

1. **Buckets → Create a Bucket**, private. Note its endpoint.
2. **Application Keys → Add a New Application Key**, allowed on that bucket only, read and write. The master key doesn't work here.
3. The **keyID** is the access key id; the **applicationKey** is the secret, shown once.

### Hetzner and DigitalOcean

Create the bucket and an access key in the same console as your server. On DigitalOcean, choose **Limited access** for the key and pick the bucket.

## Move existing files

Switching only changes where new files go. Copy the ones already on disk into the bucket from a copy of the code on the server, with the same `S3_*` settings in its `.env` and `UPLOAD_DIR` pointing at the files (`/root/harbor/data/uploads` for a default install):

```bash
pnpm --filter @harbor/storage move-to-bucket
```

## Backups

Files in a bucket aren't in Harbor's backups: the provider keeps them. Turn on versioning in the bucket if you want deleted files to be recoverable.
