# AWS architecture icons

Selected, unmodified SVG assets from the official AWS architecture icon package,
release **07312026 (July 31, 2026)**. Local filenames are shortened; SVG contents
remain identical to the source archive. Service/resource icons are 48 px; the
subnet and generic AWS cloud group icons are 32 px.

Source: [AWS architecture icons](https://aws.amazon.com/architecture/icons/).
Archive: [Icon-package_07312026.zip](https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip).

AWS's architecture icon page allows customers and partners to use these assets
to create architecture diagrams and related materials. These assets remain AWS
assets; this directory does not assign them an open-source license. Check the
source page for current guidance before reusing them outside those purposes.

The app selects an icon with `awsResourceIcon(type, family)` from
`src/lib/aws-resource-icons.ts`. Files are served from `/aws-icons/` so the
architecture diagram works without fetching third-party assets. Unknown AWS
resources use the generic AWS cloud icon. Non-AWS/custom nodes use the UI's
existing generic icons.

## Source filenames

| Local SVG                       | Original path in the AWS archive                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `acm.svg`                       | `Architecture-Service-Icons_07312026/Arch_Security-Identity/48/Arch_AWS-Certificate-Manager_48.svg`                   |
| `amplify.svg`                   | `Architecture-Service-Icons_07312026/Arch_Front-End-Web-Mobile/48/Arch_AWS-Amplify_48.svg`                            |
| `api-gateway.svg`               | `Architecture-Service-Icons_07312026/Arch_Networking-Content-Delivery/48/Arch_Amazon-API-Gateway_48.svg`              |
| `app-runner.svg`                | `Architecture-Service-Icons_07312026/Arch_Compute/48/Arch_AWS-App-Runner_48.svg`                                      |
| `application-load-balancer.svg` | `Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Elastic-Load-Balancing_Application-Load-Balancer_48.svg` |
| `aurora.svg`                    | `Architecture-Service-Icons_07312026/Arch_Databases/48/Arch_Amazon-Aurora_48.svg`                                     |
| `autoscaling.svg`               | `Architecture-Service-Icons_07312026/Arch_Management-Tools/48/Arch_AWS-Auto-Scaling_48.svg`                           |
| `aws-cloud.svg`                 | `Architecture-Group-Icons_07312026/AWS-Cloud_32.svg`                                                                  |
| `beanstalk.svg`                 | `Architecture-Service-Icons_07312026/Arch_Compute/48/Arch_AWS-Elastic-Beanstalk_48.svg`                               |
| `cloudfront.svg`                | `Architecture-Service-Icons_07312026/Arch_Networking-Content-Delivery/48/Arch_Amazon-CloudFront_48.svg`               |
| `cloudwatch-alarm.svg`          | `Resource-Icons_07312026/Res_Management-Governance/Res_Amazon-CloudWatch_Alarm_48.svg`                                |
| `cloudwatch-logs.svg`           | `Resource-Icons_07312026/Res_Management-Governance/Res_Amazon-CloudWatch_Logs_48.svg`                                 |
| `cloudwatch.svg`                | `Architecture-Service-Icons_07312026/Arch_Management-Tools/48/Arch_Amazon-CloudWatch_48.svg`                          |
| `cognito.svg`                   | `Architecture-Service-Icons_07312026/Arch_Security-Identity/48/Arch_Amazon-Cognito_48.svg`                            |
| `dynamodb.svg`                  | `Architecture-Service-Icons_07312026/Arch_Databases/48/Arch_Amazon-DynamoDB_48.svg`                                   |
| `ec2.svg`                       | `Architecture-Service-Icons_07312026/Arch_Compute/48/Arch_Amazon-EC2_48.svg`                                          |
| `ecr.svg`                       | `Architecture-Service-Icons_07312026/Arch_Containers/48/Arch_Amazon-Elastic-Container-Registry_48.svg`                |
| `ecs.svg`                       | `Architecture-Service-Icons_07312026/Arch_Containers/48/Arch_Amazon-Elastic-Container-Service_48.svg`                 |
| `efs.svg`                       | `Architecture-Service-Icons_07312026/Arch_Storage/48/Arch_Amazon-EFS_48.svg`                                          |
| `eks.svg`                       | `Architecture-Service-Icons_07312026/Arch_Containers/48/Arch_Amazon-Elastic-Kubernetes-Service_48.svg`                |
| `elasticache.svg`               | `Architecture-Service-Icons_07312026/Arch_Databases/48/Arch_Amazon-ElastiCache_48.svg`                                |
| `eventbridge.svg`               | `Architecture-Service-Icons_07312026/Arch_Application-Integration/48/Arch_Amazon-EventBridge_48.svg`                  |
| `iam-permissions.svg`           | `Resource-Icons_07312026/Res_Security-Identity/Res_AWS-Identity-Access-Management_Permissions_48.svg`                 |
| `iam-role.svg`                  | `Resource-Icons_07312026/Res_Security-Identity/Res_AWS-Identity-Access-Management_Role_48.svg`                        |
| `iam.svg`                       | `Architecture-Service-Icons_07312026/Arch_Security-Identity/48/Arch_AWS-Identity-and-Access-Management_48.svg`        |
| `internet-gateway.svg`          | `Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Amazon-VPC_Internet-Gateway_48.svg`                      |
| `kms.svg`                       | `Architecture-Service-Icons_07312026/Arch_Security-Identity/48/Arch_AWS-Key-Management-Service_48.svg`                |
| `lambda-function.svg`           | `Resource-Icons_07312026/Res_Compute/Res_AWS-Lambda_Lambda-Function_48.svg`                                           |
| `lambda.svg`                    | `Architecture-Service-Icons_07312026/Arch_Compute/48/Arch_AWS-Lambda_48.svg`                                          |
| `lightsail.svg`                 | `Architecture-Service-Icons_07312026/Arch_Compute/48/Arch_Amazon-Lightsail_48.svg`                                    |
| `load-balancer.svg`             | `Architecture-Service-Icons_07312026/Arch_Networking-Content-Delivery/48/Arch_Elastic-Load-Balancing_48.svg`          |
| `nat-gateway.svg`               | `Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Amazon-VPC_NAT-Gateway_48.svg`                           |
| `rds.svg`                       | `Architecture-Service-Icons_07312026/Arch_Databases/48/Arch_Amazon-RDS_48.svg`                                        |
| `route-table.svg`               | `Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Amazon-VPC_Router_48.svg`                                |
| `route53.svg`                   | `Architecture-Service-Icons_07312026/Arch_Networking-Content-Delivery/48/Arch_Amazon-Route-53_48.svg`                 |
| `s3.svg`                        | `Architecture-Service-Icons_07312026/Arch_Storage/48/Arch_Amazon-Simple-Storage-Service_48.svg`                       |
| `secrets-manager.svg`           | `Architecture-Service-Icons_07312026/Arch_Security-Identity/48/Arch_AWS-Secrets-Manager_48.svg`                       |
| `ses.svg`                       | `Architecture-Service-Icons_07312026/Arch_Business-Applications/48/Arch_Amazon-Simple-Email-Service_48.svg`           |
| `sns.svg`                       | `Architecture-Service-Icons_07312026/Arch_Application-Integration/48/Arch_Amazon-Simple-Notification-Service_48.svg`  |
| `sqs.svg`                       | `Architecture-Service-Icons_07312026/Arch_Application-Integration/48/Arch_Amazon-Simple-Queue-Service_48.svg`         |
| `subnet.svg`                    | `Architecture-Group-Icons_07312026/Private-subnet_32.svg`                                                             |
| `vpc.svg`                       | `Architecture-Service-Icons_07312026/Arch_Networking-Content-Delivery/48/Arch_Amazon-Virtual-Private-Cloud_48.svg`    |
| `waf.svg`                       | `Architecture-Service-Icons_07312026/Arch_Security-Identity/48/Arch_AWS-WAF_48.svg`                                   |
| `public-subnet.svg`             | `Architecture-Group-Icons_07312026/Public-subnet_32.svg`                                                              |
| `systems-manager.svg`           | `Architecture-Service-Icons_07312026/Arch_Management-Tools/48/Arch_AWS-Systems-Manager_48.svg`                        |
