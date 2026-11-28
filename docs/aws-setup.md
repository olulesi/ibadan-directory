# AWS setup

Two stages. Do **Stage 1** now so the media script can read your originals. Do **Stage 2** when
we build the hosting (S3 + CloudFront with CDK).

Use a **new IAM user just for this project**. Don't reuse a user from another project: if
this one's keys ever leak, the damage stays limited to this site.

## Stage 1: read and upload originals

### 1. Check your bucket's settings

S3 console → `ibadan-directory-originals`:

- **Properties → AWS Region**: note it (e.g. `eu-west-2`). Everything else goes in the same
  region.
- **Permissions → Block public access**: leave **all four ON**. Originals are never public;
  CloudFront serves the processed copies from a separate bucket.
- **Properties → Bucket Versioning**: **Enable** (recommended). An accidental delete or
  overwrite of an original can then be undone.

### 2. Create the IAM user

IAM console → **Users** → **Create user**

1. User name: `ibadan-directory-deploy`
2. Leave **"Provide user access to the AWS Management Console"** unticked → **Next**
3. Permissions options: **Attach policies directly**, attach nothing → **Next** → **Create user**

### 3. Give it access to the originals bucket

Open the user → **Permissions** tab → **Add permissions** → **Create inline policy** →
**JSON**, paste the following, then name it `ibadan-media-originals`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListOriginals",
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": "arn:aws:s3:::ibadan-directory-originals"
    },
    {
      "Sid": "ReadWriteOriginals",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::ibadan-directory-originals/*"
    }
  ]
}
```

`PutObject`/`DeleteObject` let you upload and tidy originals from the command line. If you only
ever upload in the console, you can drop those two.

### 4. Create an access key

User → **Security credentials** → **Access keys** → **Create access key** →
**Command Line Interface (CLI)** → tick the confirmation → **Next** → **Create access key**.
Keep this page open for the next step. Never commit these keys or paste them in chat.

### 5. Add a named profile on your Mac

```bash
aws configure --profile ibadan
```

Enter the access key ID, the secret key, the region from step 1, and `json` as the output
format. Using a named profile keeps this project's keys separate from the `ArtExploreDeploy`
user your default profile uses today.

### 6. Test it

```bash
aws sts get-caller-identity --profile ibadan
```

```bash
aws s3 ls s3://ibadan-directory-originals --profile ibadan
```

The first should show `user/ibadan-directory-deploy`. The second lists the bucket (empty is fine).

## Stage 2: hosting with CDK (later)

CDK creates the site bucket, CloudFront, and a role GitHub Actions uses to deploy (no keys
stored in GitHub).

1. **One-time bootstrap, as an admin.** CDK's first run creates its own deployment roles,
   which needs admin rights. Run it with an admin identity (your own admin user, not root):
   `npx cdk bootstrap aws://<ACCOUNT_ID>/<REGION>`. Alternatively, attach `AdministratorAccess`
   to `ibadan-directory-deploy` for this one command, then remove it.
2. **Day-to-day deploys.** Add a second inline policy, `ibadan-cdk-deploy`, to the user:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "UseCdkRoles",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::<ACCOUNT_ID>:role/cdk-hnb659fds-*"
    },
    {
      "Sid": "ReadBootstrapVersion",
      "Effect": "Allow",
      "Action": "ssm:GetParameter",
      "Resource": "arn:aws:ssm:<REGION>:<ACCOUNT_ID>:parameter/cdk-bootstrap/hnb659fds/version"
    }
  ]
}
```

3. **Custom subdomain (when you have it).** CloudFront needs its TLS certificate in
   **us-east-1**, whatever region the rest is in. CDK handles that; you'll add one DNS record
   to prove you own the domain.
