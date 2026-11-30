import yaml, json, sys

class L(yaml.SafeLoader):
    pass

def ignore(loader, suffix, node):
    return None

L.add_multi_constructor('!', ignore)

with open('c:/Users/Dhanushka Maduranga/Documents/GitHub/CodeScope/infra/aws/ecs-fargate.yaml') as f:
    d = yaml.load(f, Loader=L)

print('YAML_OK')
print('parameters:', sorted(d['Parameters'].keys()))
sg = d['Resources']['LoadBalancerSecurityGroup']['Properties']['SecurityGroupIngress']
print('sg_ingress:', json.dumps(sg, indent=2))
# sanity: every key resource survived
for r in ['CodeScopeService', 'CodeScopeDistribution', 'CodeScopeTaskDefinition', 'CloudFrontOriginRule', 'CodeScopeLogGroup', 'TaskExecutionRole']:
    assert r in d['Resources'], r
print('resources_ok:', len(d['Resources']))
