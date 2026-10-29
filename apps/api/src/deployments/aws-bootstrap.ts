export function awsBootstrap(input: {
  id: string;
  bucket: string;
  externalId: string;
  principalArn: string;
  executionPolicyArn: string;
}) {
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description:
      "Delegacao revogavel e estado Terraform do infrAI. Revise a policy de execucao antes de criar.",
    Resources: {
      StateBucket: {
        Type: "AWS::S3::Bucket",
        DeletionPolicy: "Retain",
        UpdateReplacePolicy: "Retain",
        Properties: {
          BucketName: input.bucket,
          VersioningConfiguration: { Status: "Enabled" },
          BucketEncryption: {
            ServerSideEncryptionConfiguration: [
              { ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
            ],
          },
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            BlockPublicPolicy: true,
            IgnorePublicAcls: true,
            RestrictPublicBuckets: true,
          },
          LifecycleConfiguration: {
            Rules: [
              {
                Id: "ExpireRunArtifacts",
                Status: "Enabled",
                Prefix: "runs/",
                ExpirationInDays: 7,
                NoncurrentVersionExpiration: { NoncurrentDays: 7 },
                AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
              },
            ],
          },
        },
      },
      StateBucketPolicy: {
        Type: "AWS::S3::BucketPolicy",
        Properties: {
          Bucket: { Ref: "StateBucket" },
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Deny",
                Principal: "*",
                Action: "s3:*",
                Resource: [
                  `arn:aws:s3:::${input.bucket}`,
                  `arn:aws:s3:::${input.bucket}/*`,
                ],
                Condition: { Bool: { "aws:SecureTransport": "false" } },
              },
            ],
          },
        },
      },
      DeploymentRole: {
        Type: "AWS::IAM::Role",
        Properties: {
          RoleName: `infrai-${input.id}`,
          MaxSessionDuration: 3600,
          AssumeRolePolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Principal: { AWS: input.principalArn },
                Action: "sts:AssumeRole",
                Condition: {
                  StringEquals: { "sts:ExternalId": input.externalId },
                },
              },
            ],
          },
          ManagedPolicyArns: [input.executionPolicyArn],
          Policies: [
            {
              PolicyName: "TerraformState",
              PolicyDocument: {
                Version: "2012-10-17",
                Statement: [
                  {
                    Effect: "Allow",
                    Action: [
                      "s3:ListBucket",
                      "s3:GetBucketLocation",
                      "s3:GetBucketVersioning",
                      "s3:GetBucketPublicAccessBlock",
                      "s3:GetEncryptionConfiguration",
                    ],
                    Resource: `arn:aws:s3:::${input.bucket}`,
                  },
                  {
                    Effect: "Allow",
                    Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
                    Resource: `arn:aws:s3:::${input.bucket}/*`,
                  },
                  {
                    Effect: "Deny",
                    Action: [
                      "s3:DeleteBucket",
                      "s3:PutBucketPolicy",
                      "s3:DeleteBucketPolicy",
                      "s3:PutBucketVersioning",
                      "s3:PutEncryptionConfiguration",
                      "s3:PutBucketPublicAccessBlock",
                      "s3:DeleteObjectVersion",
                    ],
                    Resource: [
                      `arn:aws:s3:::${input.bucket}`,
                      `arn:aws:s3:::${input.bucket}/*`,
                    ],
                  },
                  {
                    Effect: "Deny",
                    Action: "s3:DeleteObject",
                    Resource: `arn:aws:s3:::${input.bucket}/environments/*/terraform.tfstate`,
                  },
                  {
                    Effect: "Deny",
                    Action: "iam:*",
                    Resource: {
                      "Fn::Sub": `arn:aws:iam::\${AWS::AccountId}:role/infrai-${input.id}`,
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
    Outputs: {
      RoleArn: { Value: { "Fn::GetAtt": ["DeploymentRole", "Arn"] } },
      StateBucket: { Value: { Ref: "StateBucket" } },
    },
  };
}
