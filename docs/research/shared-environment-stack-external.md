# AWS constraints on the shared environment

Checked 2026-12-13 against the AWS documentation linked below for
[PR #130](https://github.com/movie-reservation-platform-lab/movie-platform-infra/pull/130).
The repository uses CDK 2.273.0. These are service contracts, with no live experiment.

**Can a workload be removed independently?** The
[CloudFormation import rules](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/intrinsic-function-reference-importvalue.html)
restrict these references to the same account and Region. A consumer prevents
deleting the producer or changing an imported value until that import is removed.
The current direction supports removing consumers first. To replace a shared
resource, publish a second export and migrate consumers before retiring the first.
The delivery account cannot use these imports to reach a workload account.

**What does a quiet alarm mean?** The
[ALB metrics reference](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html)
distinguishes load-balancer 5xx from target responses. Rejected connections
measure the load balancer hitting its connection limit. Both counters report
nonzero values. Treating missing counts as quiet avoids alarming on idle periods.
It also leaves a silent service indistinguishable from a healthy one on those
signals alone. A later gate needs traffic counts and candidate-specific evidence.

Neither source establishes that the project's foundations exist, that deletion
works in a live account or that the development bake receives enough traffic.

**Why does the second subnet need an S3 route?** [Amazon ECR stores image layers
in S3](https://docs.aws.amazon.com/AmazonECR/latest/userguide/vpc-endpoints.html).
In this isolated VPC, each subnet used for private image pulls needs a route
to S3. Both isolated route tables can use the same [gateway endpoint at no
additional endpoint charge](https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html).
The [interface endpoints in one zone](https://docs.aws.amazon.com/vpc/latest/privatelink/privatelink-access-aws-services.html)
remain a shared point of failure even when clients can reach them from both zones.

**Would NAT change the decision?** Yes. With a working outbound NAT route
and permitted access to the relevant AWS APIs, [ECS tasks can reach ECR and
S3](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/networking-connecting-vpc.html)
without a gateway endpoint. The second subnet is unused by tasks today.
When adding NAT, retaining the S3 gateway route in each task subnet would
keep same-Region S3 traffic off the default NAT route and avoid its per-GB
processing charge. See [gateway route selection](https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html)
and [AWS NAT pricing](https://aws.amazon.com/vpc/pricing/).

The default fixture has eight [interface endpoints billed by zone and usage](https://aws.amazon.com/privatelink/pricing/)
and one S3 gateway endpoint. Before the first split deployment, compare
Frankfurt costs for the selected features, runtime hours, data volumes, public
IPv4 and cross-zone traffic. Compare the same availability target. Include
the wider outbound access and any lost endpoint policy restrictions in the
decision. There is no measured workload bill or confirmed cheaper design here.
