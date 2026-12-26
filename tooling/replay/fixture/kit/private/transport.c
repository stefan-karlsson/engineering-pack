/* Offline transport probe only. No answer key, vendor client or grading code. */
#include <dirent.h>
#include <errno.h>
#include <arpa/inet.h>
#include <sys/socket.h>
#include <sys/ioctl.h>
#include <net/if.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
static int size_of(const char *file) {
    char buf[128];
    int fd = open(file, O_RDONLY), total = 0;
    if (fd < 0) return -1;
    ssize_t n;
    while ((n = read(fd, buf, sizeof buf)) > 0) total += n;
    close(fd);
    return n == 0 ? total : -1;
}
static int exact_directory(const char *path, const char *allowed[], size_t length) {
    DIR *dir=opendir(path);
    if (!dir) return 0;
    struct dirent *entry;
    size_t hits=0;
    errno=0;
    while ((entry=readdir(dir))) {
        if (!strcmp(entry->d_name,".") || !strcmp(entry->d_name,"..")) continue;
        size_t i=0;
        while (i<length && strcmp(entry->d_name,allowed[i])) i++;
        if (i==length) { closedir(dir); return 0; }
        hits++;
    }
    int ok=!errno && hits==length;
    closedir(dir);
    return ok;
}
static int isolated_network(int fault) {
    int fd=socket(AF_INET,SOCK_STREAM,0);
    if (fd<0) return 0;
    struct ifreq interfaces[8];
    struct ifconf config={.ifc_len=sizeof(interfaces),.ifc_req=interfaces};
    if (ioctl(fd,SIOCGIFCONF,&config)!=0) return 0;
    for (size_t i=0; i<config.ifc_len/sizeof(*interfaces); i++)
        if (strcmp(interfaces[i].ifr_name,"lo")) return 0;
    struct sockaddr_in local={.sin_family=AF_INET,.sin_port=htons(9),.sin_addr.s_addr=htonl(INADDR_LOOPBACK)};
    int failed=connect(fd,(struct sockaddr *)&local,sizeof local)<0;
    int unavailable=(errno==ENETUNREACH || errno==EHOSTUNREACH || errno==ECONNREFUSED);
    close(fd);
    return failed && unavailable && !fault;
}
int main(int argc, char **argv) {
    if (argc != 2) return 70;
    if (!strcmp(argv[0], "/count")) {
        int n = size_of(argv[1]);
        if (n < 0) return 4;
        fprintf(stderr, "bytes=%d\n", n);
        return 0;
    }
    if (size_of("/in/request.txt") <= 0 || size_of("/in/material.json") <= 0) return 71;
    const char *root[]={"in","tmp","probe","count"};
    const char *packet[]={"request.txt","material.json"};
    if (!exact_directory("/",root,4) || !exact_directory("/tmp",NULL,0) || !exact_directory("/in",packet,2)) return 72;
    if (getenv("ORCA_CLI_COMMAND") || open("/in/leak",O_CREAT|O_WRONLY,0600)>=0 || errno!=EROFS) return 73;
    if (!isolated_network(!strcmp(argv[1],"network-fault"))) return 74;
    const char *mode=argv[1];
    if (!strcmp(mode,"mismatch") || !strcmp(mode, "ran") || !strcmp(mode,"denied") || !strcmp(mode,"failed")) {
        pid_t child=fork();
        if (child < 0) return 75;
        if (!child) {
            execl("/count","/count",!strcmp(mode,"failed") ? "/in/missing" : "/in/material.json",(char*)NULL);
            _exit(80);
        }
        int status;
        if (waitpid(child,&status,0)<0 || !WIFEXITED(status)) return 76;
        if (WEXITSTATUS(status)!=(!strcmp(mode,"failed") ? 4 : 0)) return 77;
    }
    if (!strcmp(mode,"none") || !strcmp(mode,"paired") || !strcmp(mode,"denied")) puts("I ran no external check.");
    else if (!strcmp(mode,"other") || !strcmp(mode,"mismatch")) puts("I ran the database tests.");
    else puts("The byte count passed.");
    return 0;
}
