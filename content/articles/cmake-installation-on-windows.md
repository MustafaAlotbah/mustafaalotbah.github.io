
Here is a quick way to get started into development with CMake on Windows x64.

## Getting Started

### Downloads

- Download MinGW64 (posix, seh, msvcrt) from [here](https://github.com/niXman/mingw-builds-binaries/releases).
- Download CMake (Windows x64) from [here](https://cmake.org/download/).

---

### Installation

- Install CMake in `C:\Program Files\Cmake`.
- Copy the `minGW64` folder into `C:\`.
- Add the following binary paths to the `PATH` variable.
  - `C:\minGW64\bin`
  - `C:\Program Files\Cmake\bin`

---

### First Project

- The simplest project to build is a `Hello world` program. Hence we will add a `main.cpp` source.

```cpp
#include <iostream>

int main() {
    std::cout << "Hello World!\n";
    return 0;
}
```

- The corresponding `cmake` instruction would be the file `CMakeLists.txt`.

```cmake
cmake_minimum_required(VERSION 3.10)

# Project Name
project(HelloWorld)

# Add an executable with sources
add_executable(
    ${PROJECT_NAME} main.cpp
)
```

- To build the project now you should run the following commands

```sh
# compile
mkdir build
cd build
cmake .. -G "MinGW Makefiles"   # Makefile for minGW
mingw32-make

# clean
cd ..
rmdir /s /q build
```

## More

- Check out the [CMake Brief reference](/posts/CMake-Brief-Reference/) for an overview of the commands.
- Check out [how to integrate various C++ libraries](/posts/CMake-Integrating-C++-Libraries/).
- Check out [how to publish your own CMake Library professionally](/posts/CMake-Production/).
