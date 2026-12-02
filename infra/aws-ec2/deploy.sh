#!/usr/bin/env bash
set -euo pipefail

REGION="${AWS_REGION:-ap-south-1}"
INSTANCE_NAME="${INSTANCE_NAME:-valk-dev-server}"
INSTANCE_TYPE="${INSTANCE_TYPE:-t3.small}"
SG_NAME="${SG_NAME:-valk-dev-sg}"
KEY_NAME="${KEY_NAME:-valk-dev-key}"
KEY_FILE="${HOME}/.ssh/${KEY_NAME}.pem"
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

echo "==> Checking AWS credentials (region: ${REGION})..."
aws sts get-caller-identity --region "${REGION}"

ACCOUNT_ID="$(aws sts get-caller-identity --region "${REGION}" --query 'Account' --output text)"
S3_BUCKET="${S3_PRIVATE_BUCKET:-valk-private-media-${ACCOUNT_ID}-${REGION}}"
IAM_ROLE_NAME="${IAM_ROLE_NAME:-valk-ec2-s3-ses-role}"
IAM_PROFILE_NAME="${IAM_PROFILE_NAME:-valk-ec2-s3-ses-profile}"
DOMAIN="${CUSTOM_DOMAIN:-valktutoring.com}"
SES_FROM="${SES_FROM_EMAIL:-noreply@${DOMAIN}}"
EMAIL_MODE="${EMAIL_PROVIDER_MODE:-}"

# 1A. Private S3 Bucket for Recordings, Whiteboards, Presentations & Private Attachments
if ! aws s3api head-bucket --bucket "${S3_BUCKET}" --region "${REGION}" 2>/dev/null; then
  echo "==> Creating private S3 bucket: ${S3_BUCKET} (${REGION})..."
  aws s3api create-bucket \
    --bucket "${S3_BUCKET}" \
    --region "${REGION}" \
    --create-bucket-configuration "LocationConstraint=${REGION}" >/dev/null
fi
aws s3api put-public-access-block \
  --bucket "${S3_BUCKET}" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true >/dev/null
aws s3api put-bucket-encryption \
  --bucket "${S3_BUCKET}" \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' >/dev/null
aws s3api put-bucket-cors \
  --bucket "${S3_BUCKET}" \
  --cors-configuration "{\"CORSRules\":[{\"AllowedHeaders\":[\"*\"],\"AllowedMethods\":[\"GET\",\"PUT\",\"HEAD\"],\"AllowedOrigins\":[\"https://${DOMAIN}\",\"http://localhost:3000\"],\"ExposeHeaders\":[\"ETag\",\"Content-Length\",\"Content-Range\",\"Accept-Ranges\"],\"MaxAgeSeconds\":3600}]}" >/dev/null
echo "==> S3 Private Bucket Ready: s3://${S3_BUCKET}"

# 1B. Least-Privilege EC2 IAM Instance Role (S3 bucket + SES SendEmail; zero static keys on EC2)
if ! aws iam get-role --role-name "${IAM_ROLE_NAME}" >/dev/null 2>&1; then
  echo "==> Creating IAM Role ${IAM_ROLE_NAME}..."
  aws iam create-role \
    --role-name "${IAM_ROLE_NAME}" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
fi
aws iam put-role-policy \
  --role-name "${IAM_ROLE_NAME}" \
  --policy-name "valk-s3-ses-policy" \
  --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"s3:PutObject\",\"s3:GetObject\",\"s3:DeleteObject\",\"s3:ListBucket\"],\"Resource\":[\"arn:aws:s3:::${S3_BUCKET}\",\"arn:aws:s3:::${S3_BUCKET}/*\"]},{\"Effect\":\"Allow\",\"Action\":[\"ses:SendEmail\",\"ses:SendRawEmail\"],\"Resource\":\"*\"}]}" >/dev/null
if ! aws iam get-instance-profile --instance-profile-name "${IAM_PROFILE_NAME}" >/dev/null 2>&1; then
  aws iam create-instance-profile --instance-profile-name "${IAM_PROFILE_NAME}" >/dev/null
  aws iam add-role-to-instance-profile --instance-profile-name "${IAM_PROFILE_NAME}" --role-name "${IAM_ROLE_NAME}" >/dev/null
  sleep 8
fi

# 1C. AWS SES Domain Identity + EasyDKIM DNS Verification in Route 53 (so noreply@DOMAIN can send real emails)
echo "==> Ensuring AWS SES domain identity for ${DOMAIN} (${REGION})..."
if ! aws sesv2 get-email-identity --region "${REGION}" --email-identity "${DOMAIN}" >/dev/null 2>&1; then
  aws sesv2 create-email-identity --region "${REGION}" --email-identity "${DOMAIN}" >/dev/null || true
fi
DKIM_TOKENS="$(aws sesv2 get-email-identity --region "${REGION}" --email-identity "${DOMAIN}" --query 'DkimAttributes.Tokens' --output text 2>/dev/null || true)"
HOSTED_ZONE_ID="$(aws route53 list-hosted-zones-by-name --dns-name "${DOMAIN}." --query "HostedZones[?Name=='${DOMAIN}.'].Id | [0]" --output text 2>/dev/null || true)"
if [[ -n "${DKIM_TOKENS}" && "${DKIM_TOKENS}" != "None" && -n "${HOSTED_ZONE_ID}" && "${HOSTED_ZONE_ID}" != "None" ]]; then
  CHANGES="["
  FIRST=1
  for TOK in ${DKIM_TOKENS}; do
    [[ "${FIRST}" -eq 0 ]] && CHANGES="${CHANGES},"
    FIRST=0
    CHANGES="${CHANGES}{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"${TOK}._domainkey.${DOMAIN}.\",\"Type\":\"CNAME\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"${TOK}.dkim.amazonses.com\"}]}}"
  done
  CHANGES="${CHANGES}]"
  aws route53 change-resource-record-sets --hosted-zone-id "${HOSTED_ZONE_ID}" --change-batch "{\"Changes\":${CHANGES}}" >/dev/null || true
  echo "==> Route 53 SES DKIM records upserted for ${DOMAIN}."
fi

# 1. Default VPC
VPC_ID="$(aws ec2 describe-vpcs --region "${REGION}" --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)"
if [[ -z "${VPC_ID}" || "${VPC_ID}" == "None" ]]; then
  echo "ERROR: No default VPC found in ${REGION}."
  exit 1
fi
echo "==> Using Default VPC: ${VPC_ID}"

# 2. Security Group (SSH 22, HTTP 80, HTTPS 443; Postgres stays private inside Docker)
SG_ID="$(aws ec2 describe-security-groups --region "${REGION}" --filters Name=group-name,Values="${SG_NAME}" Name=vpc-id,Values="${VPC_ID}" --query 'SecurityGroups[0].GroupId' --output text)"
if [[ -z "${SG_ID}" || "${SG_ID}" == "None" ]]; then
  echo "==> Creating security group ${SG_NAME}..."
  SG_ID="$(aws ec2 create-security-group --region "${REGION}" --group-name "${SG_NAME}" --description "VALK dev container host (SSH, HTTP, HTTPS)" --vpc-id "${VPC_ID}" --query 'GroupId' --output text)"
  for PORT in 22 80 443; do
    aws ec2 authorize-security-group-ingress --region "${REGION}" --group-id "${SG_ID}" --protocol tcp --port "${PORT}" --cidr 0.0.0.0/0 >/dev/null
  done
fi
echo "==> Security Group: ${SG_ID}"

# 3. SSH Key Pair
mkdir -p "${HOME}/.ssh"
if ! aws ec2 describe-key-pairs --region "${REGION}" --key-names "${KEY_NAME}" >/dev/null 2>&1; then
  echo "==> Creating EC2 key pair ${KEY_NAME} -> ${KEY_FILE}"
  aws ec2 create-key-pair --region "${REGION}" --key-name "${KEY_NAME}" --query 'KeyMaterial' --output text > "${KEY_FILE}"
  chmod 600 "${KEY_FILE}"
elif [[ ! -f "${KEY_FILE}" ]]; then
  echo "ERROR: Key pair ${KEY_NAME} exists in AWS but ${KEY_FILE} is missing locally. Set KEY_NAME to a new name or restore ${KEY_FILE}."
  exit 1
fi

# 4. Find or Launch Ubuntu 24.04 EC2 Instance (t3.small, 20GB gp3)
INSTANCE_ID="$(aws ec2 describe-instances --region "${REGION}" \
  --filters "Name=tag:Name,Values=${INSTANCE_NAME}" "Name=instance-state-name,Values=pending,running" \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)"

if [[ -z "${INSTANCE_ID}" || "${INSTANCE_ID}" == "None" ]]; then
  echo "==> Looking up latest Ubuntu 24.04 LTS AMI in ${REGION}..."
  AMI_ID="$(aws ssm get-parameter --region "${REGION}" \
    --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
    --query 'Parameter.Value' --output text)"
  echo "==> Launching ${INSTANCE_TYPE} EC2 instance (${AMI_ID})..."

  USER_DATA=$(cat <<'EOF'
#!/usr/bin/env bash
set -euxo pipefail
# Add 2GB swap so Docker builds run smoothly on t3.small (2GB RAM)
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
apt-get update -y
apt-get install -y ca-certificates curl gnupg
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker ubuntu
systemctl enable --now docker
mkdir -p /opt/valk
chown ubuntu:ubuntu /opt/valk
touch /var/log/valk-bootstrap-done
EOF
)

  INSTANCE_ID="$(aws ec2 run-instances --region "${REGION}" \
    --image-id "${AMI_ID}" \
    --instance-type "${INSTANCE_TYPE}" \
    --key-name "${KEY_NAME}" \
    --security-group-ids "${SG_ID}" \
    --block-device-mappings '[{"DeviceName":"/dev/sda1","Ebs":{"VolumeSize":20,"VolumeType":"gp3","DeleteOnTermination":true}}]' \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=${INSTANCE_NAME}},{Key=Project,Value=VALK}]" \
    --user-data "${USER_DATA}" \
    --query 'Instances[0].InstanceId' --output text)"

  echo "==> Waiting for EC2 instance ${INSTANCE_ID} to reach running state..."
  aws ec2 wait instance-running --region "${REGION}" --instance-ids "${INSTANCE_ID}"
fi

PUBLIC_IP="$(aws ec2 describe-instances --region "${REGION}" --instance-ids "${INSTANCE_ID}" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"
DASHED_IP="${PUBLIC_IP//./-}"

# Ensure EC2 Instance has IAM Instance Profile attached for S3 + SES access (IMDSv2)
CURRENT_PROFILE="$(aws ec2 describe-instances --region "${REGION}" --instance-ids "${INSTANCE_ID}" --query 'Reservations[0].Instances[0].IamInstanceProfile.Arn' --output text 2>/dev/null || true)"
if [[ -z "${CURRENT_PROFILE}" || "${CURRENT_PROFILE}" == "None" ]]; then
  echo "==> Attaching IAM Instance Profile ${IAM_PROFILE_NAME} to ${INSTANCE_ID}..."
  aws ec2 associate-iam-instance-profile \
    --region "${REGION}" \
    --instance-id "${INSTANCE_ID}" \
    --iam-instance-profile "Name=${IAM_PROFILE_NAME}" >/dev/null
fi
# Allow Docker containers (1 extra network hop) to reach EC2 IMDSv2 for IAM role credentials
aws ec2 modify-instance-metadata-options \
  --region "${REGION}" \
  --instance-id "${INSTANCE_ID}" \
  --http-put-response-hop-limit 2 \
  --http-endpoint enabled >/dev/null

echo "==> EC2 Instance: ${INSTANCE_ID}"
echo "==> Public IP:    ${PUBLIC_IP}"
echo "==> HTTPS Domain: https://${DOMAIN}"
echo "==> S3 Bucket:    s3://${S3_BUCKET}"
echo "==> SES Sender:   ${SES_FROM}"

SSH_OPTS="-i ${KEY_FILE} -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=10"

echo "==> Waiting for SSH and Docker bootstrap on ${PUBLIC_IP}..."
for i in $(seq 1 40); do
  if ssh ${SSH_OPTS} ubuntu@"${PUBLIC_IP}" "test -f /var/log/valk-bootstrap-done && docker compose version >/dev/null 2>&1" 2>/dev/null; then
    break
  fi
  sleep 6
done

echo "==> Packaging VALK source archive..."
TARBALL="/tmp/valk-deploy.tar.gz"
COPYFILE_DISABLE=1 tar -C "${ROOT_DIR}" \
  --exclude='./node_modules' \
  --exclude='./.git' \
  --exclude='./.local-data' \
  --exclude='./backups' \
  --exclude='./apps/web/.next' \
  --exclude='./apps/mobile' \
  --exclude='./*.log' \
  -czf "${TARBALL}" .

echo "==> Uploading source to EC2 (${PUBLIC_IP}:/opt/valk)..."
scp ${SSH_OPTS} "${TARBALL}" ubuntu@"${PUBLIC_IP}":/tmp/valk-deploy.tar.gz
rm -f "${TARBALL}"

echo "==> Building and starting Docker containers on EC2 (postgres, api, worker, web, caddy)..."
ssh ${SSH_OPTS} ubuntu@"${PUBLIC_IP}" bash -s -- "${DOMAIN}" "${REGION}" "${S3_BUCKET}" "${SES_FROM}" "${EMAIL_MODE}" <<'REMOTE_EOF'
set -euo pipefail
DOMAIN="$1"
AWS_REGION="$2"
S3_BUCKET="$3"
SES_FROM="$4"
EMAIL_MODE="${5:-}"
mkdir -p /opt/valk
tar -xzf /tmp/valk-deploy.tar.gz -C /opt/valk
rm -f /tmp/valk-deploy.tar.gz
cd /opt/valk

if [ ! -f .env.aws ]; then
  rand_hex() { openssl rand -hex 24; }
  cat > .env.aws <<ENV_EOF
DOMAIN=${DOMAIN}
AWS_REGION=${AWS_REGION}
STORAGE_PROVIDER_MODE=S3_PRIVATE
S3_PRIVATE_BUCKET=${S3_BUCKET}
EMAIL_PROVIDER_MODE=${EMAIL_MODE:-MOCK}
SES_FROM_EMAIL=${SES_FROM}
POSTGRES_USER=valk
POSTGRES_PASSWORD=$(rand_hex)
POSTGRES_DB=valk_tutoring
SESSION_SECRET=$(rand_hex)
PAYMENT_WEBHOOK_SECRET=$(rand_hex)
ESIGN_WEBHOOK_SECRET=$(rand_hex)
VIDEO_SIGNING_SECRET=$(rand_hex)
VIDEO_WEBHOOK_SECRET=$(rand_hex)
DRM_SIGNING_SECRET=$(rand_hex)
ENV_EOF
  chmod 600 .env.aws
else
  upsert_env() {
    local k="$1" v="$2"
    if grep -q "^${k}=" .env.aws; then
      sed -i "s|^${k}=.*|${k}=${v}|" .env.aws
    else
      echo "${k}=${v}" >> .env.aws
    fi
  }
  upsert_env DOMAIN "${DOMAIN}"
  upsert_env AWS_REGION "${AWS_REGION}"
  upsert_env STORAGE_PROVIDER_MODE "S3_PRIVATE"
  upsert_env S3_PRIVATE_BUCKET "${S3_BUCKET}"
  if [ -n "${EMAIL_MODE}" ]; then
    upsert_env EMAIL_PROVIDER_MODE "${EMAIL_MODE}"
  fi
  upsert_env SES_FROM_EMAIL "${SES_FROM}"
fi

docker compose -f infra/aws-ec2/docker-compose.aws.yml --env-file .env.aws build api
docker compose -f infra/aws-ec2/docker-compose.aws.yml --env-file .env.aws build worker
docker compose -f infra/aws-ec2/docker-compose.aws.yml --env-file .env.aws build web
docker compose -f infra/aws-ec2/docker-compose.aws.yml --env-file .env.aws up -d
docker compose -f infra/aws-ec2/docker-compose.aws.yml --env-file .env.aws ps
REMOTE_EOF

echo ""
echo "================================================================"
echo "VALK Deployment Complete!"
echo "Live HTTPS URL: https://${DOMAIN}"
echo "Health Check:   https://${DOMAIN}/health"
echo "SSH Access:     ssh -i ${KEY_FILE} ubuntu@${PUBLIC_IP}"
echo "Demo Accounts:  teacher.maya@lumina.test / student.arjun@lumina.test / guardian.meera@lumina.test (Password123!)"
echo "================================================================"
