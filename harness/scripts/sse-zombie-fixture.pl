use strict;
use warnings;
use POSIX qw(setsid _exit);

$| = 1;
alarm 10;
my $child = fork();
die "fork failed" unless defined $child;
if ($child == 0) {
  my $session = setsid();
  _exit(1) unless defined($session) && $session > 0;
  print "detached $$\n";
  _exit(0);
}
# The supervisor tests the child while this parent is still withholding waitpid.
my $release = <STDIN>;
waitpid($child, 0) == $child or die "waitpid failed";
print "reaped $child\n";
