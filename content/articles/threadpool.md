
## Introduction

On a multi-core machine, a program is only as fast as the work it can spread across the cores. Threads provide a mechanism to execute multiple tasks concurrently, the overhead associated with creating and destroying threads can be substantial. This overhead becomes especially significant in compute-intensive applications, where the cost of thread management can outweigh the benefits of parallel execution.

To mitigate these issues, a **thread pool** is used—a collection of pre-instantiated threads that can be reused to execute multiple tasks. These **worker threads** sit idle, waiting for tasks to arrive in a queue, and execute them as soon as they become available. The cores stay busy, and no task waits for a thread to be created.

In my measurements, a persistent thread pool made a clear difference. In benchmarking tests, we observed a reduction in execution time by up to 25% compared to traditional methods that involve frequent thread creation and destruction. The time spent creating and destroying threads went down by **20%**.

In this tutorial, we design and implement a thread pool in C++, covering its interface, its internals, how it shuts down safely and how to use it for parallel loops.

## Understanding Thread Pools

A **thread pool** is a mechanism that maintains a set of worker threads, which are created at application startup or on demand, and are reused to handle multiple tasks throughout their lifetime. Instead of spawning a new thread for each task—which can be costly in terms of performance and system resources—tasks are enqueued, and the next available worker thread executes them. This approach offers several significant benefits.

### Benefits of Using a Thread Pool

- **Resource Management**. Reusing threads reduces the overhead associated with thread creation and destruction.
- **Scalability**. A thread pool can be scaled according to the hardware capabilities, optimizing performance on multi-core systems.
- **Control Over Concurrency**. It limits the number of concurrent threads, preventing resource saturation and contention.

By maintaining a pool of worker threads, we can efficiently manage concurrency, improve performance, and reduce the complexity of thread management in our applications.

## Designing the Thread Pool

To build an effective thread pool, we need to carefully design its structure and components. We'll start by defining the public interface of our `ThreadPool` class and then look at the internal data structures and synchronization mechanisms that will manage the worker threads and tasks.

### Class Layout

The public interface of our `ThreadPool` class provides methods to interact with the thread pool.

```cpp

class ThreadPool
{
public:
    // Obtain the singleton instance of the thread pool
    static ThreadPool& instance();
    
    // Destructor to clean up resources
    ~ThreadPool();
    
    // Initialize and start worker threads
    void start();

    // Signal worker threads to stop and join them
    void stop();

    // Enqueue a task for execution
    template<class Func, class... Args>
    auto enqueue(Func&& function, Args&& ... args);

    // Get number of workers
    [[nodiscard]] size_t getWorkerCount() const;
    
    // ...

private:
    // Private constructor to enforce singleton pattern
    explicit ThreadPool();    
    
    // Worker thread function that processes tasks
    void worker();

    // Internal data structures and synchronization primitives
    // ...
}
```

- **Singleton Pattern**. A singleton pattern ensures that only one instance of the thread pool exists throughout the application, centralizing thread management.
- **Task Enqueuing**. The `enqueue()` method allows tasks to be submitted to the thread pool for asynchronous execution.
- **Thread Control Methods**. The `start()` and `stop()` methods manage the lifecycle of the worker threads, allowing the thread pool to be started and stopped as needed.

### Internal Data Structures

To manage the worker threads and tasks, we need to define the internal data structures that will hold these elements and ensure thread-safe operations.

#### Worker Threads

The pool of worker threads is managed using a `std::vector` of `std::thread` objects. This container allows for storage and iteration over the threads, with the potential to dynamically resize the pool based on demand

```cpp
class ThreadPool
{
    // ...
private:
    // ...
    // Container for worker threads
    std::vector<std::thread> workers_;

    // Mutex for synchronizing access to workers_
    std::mutex workersMutex_;
}
```

The `workersMutex_` guarantees thread-safe access to the worker thread container, ensuring that concurrent modifications—such as starting or stopping threads—do not cause race conditions or data corruption. By locking the vector during critical operations, we prevent simultaneous reads and writes that could lead to undefined behavior.

#### Task Queue

Tasks to be executed by the worker threads are encapsulated as `std::function<void()>` objects, which provide a generic, type-erased representation of callable entities (functions, lambdas, functors, etc.). These tasks are stored in an `std::queue`, representing a FIFO (first-in, first-out) structure for work items.

```cpp
class ThreadPool
{
    // ...
private:
    // ...
    // Queue of tasks awaiting execution
    std::queue<std::function<void()>> tasks_;

    // Mutex for synchronizing access to tasks_
    std::mutex tasksMutex_;
}
```

The `tasksMutex_` ensures that multiple threads can safely add or remove tasks from the queue, avoiding potential race conditions during concurrent task submissions. The use of a queue guarantees that tasks are processed in the order they are submitted, maintaining fairness in task scheduling.

### Control Flags

We need control flags to manage the state of the thread pool and coordinate actions between the main thread and the worker threads.

- **`isStarted_`** indicates whether the thread pool is currently active. It is set to `true` once the pool is initialized and worker threads are spawned.

- **`isStopRequested_`** signals a stop request to worker threads, indicating that they should finish their current tasks and terminate.

```cpp
class ThreadPool
{
    // ...
private:
    // ...
    // Flag indicating if the thread pool is active
    std::atomic<bool> isStarted_;

    // Flag indicating a stop request
    std::atomic<bool> isStopRequested_;
}
```

Atomic variables guarantee that read and write operations are performed atomically on booleans, so that every thread sees a consistent value without taking a lock. This design minimizes synchronization overhead while maintaining correctness.

### Condition Variable

A `std::condition_variable` is used to manage the coordination between the producer (the thread submitting tasks) and the consumers (the worker threads). The condition variable allows worker threads to sleep while waiting for tasks and to be awakened when new tasks are available or when a stop signal is issued.

```cpp
class ThreadPool
{
    // ...
private:
    // ...
    std::condition_variable stateChanged_; // Condition variable for task availability and stop signals
}
```

The condition variable is essential for reducing CPU usage, as worker threads are not constantly polling the task queue. Instead, they sleep and are only awakened when there is work to be done or when a stop condition is met.

### Number of Threads

The number of worker threads in the pool is typically determined by the number of hardware concurrency units (CPU cores) available on the host machine. This allows the pool to scale effectively based on the system's capabilities.

```cpp
class ThreadPool
{
    // ...
private:
    // ...
    size_t numThreads_; // Number of worker threads to spawn
}
```

By default, the thread pool initializes a number of threads equal to the system's hardware concurrency, ensuring that tasks are processed efficiently without overwhelming the system's resources. For more on initializing the thread pool, see [Section 4.4](#starting-the-thread-pool).

## Implementing the Thread Pool

With the design in place, we proceed to implement the thread pool, focusing on how the components work together to manage concurrency.

### Constructor

The constructor initializes the thread pool's state, allocates resources, and prepares the internal structures needed for task management.

```cpp
ThreadPool::ThreadPool() :
    isStarted_(false),
    isStopRequested_(false),
    numThreads_(std::thread::hardware_concurrency())
{
    // Reserve space for the worker threads to optimize memory allocation
    workers_.reserve(numThreads_);
}
```

- **Flag Initialization**. The `isStarted_` and `isStopRequested_` flags are initialized to `false`, indicating that the thread pool has not yet started, and no stop requests have been made.

- **Thread Count Determination**. The `numThreads_` variable is set to the number of hardware concurrency units, which is typically the number of CPU cores available on the system.

- **Memory Pre-allocation**. The call to `workers_.reserve(numThreads_)` pre-allocates memory for the worker threads, improving performance by reducing dynamic memory allocations during thread creation.

### Singleton Instance

The singleton pattern ensures that only one instance of the thread pool exists throughout the application's lifecycle. This is achieved using Meyer's singleton, which is both thread-safe and lazy-initialized.

```cpp
ThreadPool& ThreadPool::instance(size_t threads)
{
    // Meyer's singleton ensures thread-safe initialization in C++11 and above
    static ThreadPool instance(threads);
    return instance;
}
```

This ensures that only one instance of the thread pool exists. We also delete the copy constructor and assignment operator to prevent copying.

```cpp
ThreadPool::ThreadPool(ThreadPool const&)     = delete;
void ThreadPool::operator=(ThreadPool const&) = delete;
```

This prevents the creation of multiple thread pool instances, which could lead to resource contention and inconsistent behavior across different parts of the application.

### Destructor

The destructor ensures that all worker threads are properly joined and resources are released when the thread pool is destroyed.

```cpp
ThreadPool::~ThreadPool()
{
    // Ensure that the thread pool is stopped and resources are cleaned up
    stop();
}
```

Calling `stop()` ensures that all worker threads complete their current tasks and terminate gracefully before the thread pool is destroyed. For more on the stop mechanism, see [Section 4.5](#stopping-the-thread-pool).

### Starting the Thread Pool

The `start()` method initializes the thread pool by spawning the worker threads in the following steps.

1. **Acquire Lock on `workersMutex_`**. Ensure thread-safe access to `workers_`.
2. **Check if Already Started**. Return immediately if `isStarted_` is `true`.
3. **Set Control Flags**. Set `isStarted_` to `true` and `isStopRequested_` to `false`.
4. **Spawn Worker Threads**.
    - Loop from `0` to `numThreads_ - 1`.
    - Emplace new `std::thread` objects into `workers_`, each running the `worker()` function.

```cpp
void ThreadPool::start()
{ 
        d, do nothing
    if (isStarted_) return;

    // Set control flags
    isStarted_ = true;
    isStopped_ = false;

    // Lock the workers mutex to ensure thread-safe access
    std::lock_guard<std::mutex> lock(workersMutex_);

    // Spawn the worker threads
    for (size_t i = 0; i < numThreads_; ++i)
    {
        workers_.emplace_back(&ThreadPool::worker, this);
    }
}
```

### Stopping the Thread Pool

The `stop()` method gracefully shuts down the thread pool in the following steps.

1. **Acquire Lock on `workersMutex_`**. Ensure thread-safe access to `workers_`.
2. **Set `isStopRequested_` Flag**. Indicate that a stop has been requested.
3. **Notify All Worker Threads**. Use `stateChanged_.notify_all()` to wake up all waiting threads.
4. **Join Worker Threads**.
    - Iterate over workers.
    - For each thread, check if `joinable()` and call `join()`.
5. **Clear Worker Threads Container**. Remove all threads from `workers_`.
6. **Reset `isStarted_` Flag**. Set `isStarted_` to `false`.

```cpp
void ThreadPool::stop()
{
    // Set stop requested flag and notify all worker threads
    isStopRequested_ = true;
    stateChanged_.notify_all();    

    // Mutual Exclusion
    std::lock_guard lock(workersMutex_);

    // Join all worker threads
    for (std::thread& worker : workers_)
    {
        if (!worker.joinable()) continue;
        worker.join();
    }
    // Remove (joined) worker threads
    workers_.clear();

    // Reset
    isStarted_ = false;
}
```

- **Graceful Termination**. Ensures that all threads complete their execution before proceeding.
- **Resource Cleanup**. Prevents resource leaks by clearing the container.

### Worker Thread Function

The `worker()` function defines the behavior of each worker thread. It continuously checks for tasks or a stop signal, executing tasks as they become available.

- **Enter Infinite Loop**. Continuously check for tasks or stop signals.
- **Task Retrieval**.
  - Acquire a `std::unique_lock` on `tasksMutex_`.
  - Use `stateChanged_.wait()` with a predicate to wait for a task or stop signal.
- **Check Termination Condition**.
  - If `isStopRequested_` is `true` and `tasks_` is empty, exit the loop.
- **Check for Available Tasks**.
  - If `tasks_` is empty, continue to the next iteration.
- **Retrieve and Remove Task**.
  - Move the task from the front of `tasks_` to a local variable.
  - Pop the task from the queue.
- **Execute Task**.
  - If the task is valid, call it.

```cpp
void ThreadPool::worker()
{
    // keep running
    while (true)
    {
        // Task wrapper
        std::function<void()> task;
        
        {
            // Enter Mutual Exclusion
            std::unique_lock<std::mutex> lock(tasksMutex_);
            
            // Wait for a task to become available or a stop request
            stateChanged_.wait(
                lock,
                [this] { return isStopRequested_ || !tasks_.empty(); }
            );
            
            // Exit if stop has been requested and no tasks are pending
            if (isStopRequested_ && tasks_.empty()) return;
            
            // Continue waiting if no tasks are available
            if (tasks_.empty()) continue;
            
            // Retrieve the next task from the queue
            task = std::move(tasks_.front());
            tasks_.pop();
        }
        
        // Execute the task if it is valid
        if (!task) continue;
        task();
    }
}
```

### Enqueuing Tasks

Tasks are enqueued into the thread pool using the `enqueue()` method. This method accepts any callable object and its arguments, wrapping them into a task that can be executed asynchronously.

### Designing the `enqueue()` Function Template

We start by defining a function template that can accept any callable object (functions, lambdas, functors) along with its arguments.

```cpp
template<class Func, class... Args>
auto enqueue(Func&& func, Args&& ... args)
```

- `Func` represents the type of the callable object.
- `Args...` represents a parameter pack of argument types for the callable.

By using a template, we enable the function to deduce the types automatically, providing a generic interface for task submission.

### Deducing the Return Type

To handle the return value of the callable, we need to determine its return type at compile time. We use `std::invoke_result` from the `<type_traits>` header.

```cpp
typename std::invoke_result<Func, Args...>::type
```

**`std::invoke_result`** determines the result type of invoking `Func` with arguments `Args...`.

### Returning a Future Object

Instead of executing the task immediately and returning the result, we execute it asynchronously and return a `std::future` that will hold the result once the task is completed.

```cpp
template<class Func, class... Args>
auto enqueue(Func&& func, Args&& ... args) -> std::future<typename std::invoke_result<Func, Args...>::type>
```

**`std::future`** provides a mechanism to access the result of an asynchronous operation and allows the caller to retrieve the result at a later time without blocking the current thread.

### Implementation of Enqueuing Tasks

1. Make sure the Threadpool has started
2. We need a way to communicate the result of the task back to the caller. We do this by creating a `std::promise` and obtaining its associated `std::future`
3. **Promise**. An object that can store a value or an exception to be retrieved by a `std::future`.
4. **Shared Ownership**. We use `std::shared_ptr` to allow the promise to be shared between the enqueuing thread and the worker thread.
5. Add the wrapped function to the queue of tasks
6. Notify a worker that there is a new task

```cpp
template<class Func, class... Args>
auto enqueue(Func&& func, Args&& ... args) -> std::future<typename std::invoke_result<Func, Args...>::type>
{
    // Alias for the function's return type
    using return_type = typename std::invoke_result<Func, Args...>::type;

    // Make sure the threadpool has started
    start();

    // Create a shared promise to hold the result or exception
    auto task_promise = std::make_shared<std::promise<return_type>>();
    std::future<return_type> result = task_promise->get_future();

    // Bind the function with its arguments
    auto task_func = std::bind(std::forward<Func>(func), std::forward<Args>(args)...);

    // Create a task wrapper that catches exceptions
    auto task_wrapper = /* ... */;

    {
        std::unique_lock<std::mutex> lock(tasksMutex_);

        if (isStopRequested_) throw std::runtime_error("enqueue on stopped ThreadPool");

        // Enqueue the task wrapper
        tasks_.emplace(task_wrapper);

        // notify one worker that we have emplaced a new task
        stateChanged_.notify_one();
    }

    // Return the future onject
    return result;
}
```

### Wrapping Function as Tasks

Instead of running the functions directly, we can wrap them as **tasks** and gain more control to see whether an exception was thrown.

1. Try to execute the function
2. Set the value of the task promise as result
3. If an exception was thrown
    - Stop the threadpool
    - Add the exception to the task's promise

```cpp
[this, task_promise, task_func]
{
    try
    {
        if constexpr (std::is_void_v<return_type>)
        {
            // Return type is void
            task_func();
            task_promise->set_value();
        }
        else
        {
            // Return type is void
            task_promise->set_value(task_func());
        }
    }
    catch (...)
    {
        if (!isStopRequested_) isStopRequested_ = true;

        // notify all workers we stopped
        stateChanged_.notify_all();
        task_promise->set_exception(std::current_exception());
    }
};
```

## Parallelizing For Loop

One of the key advantages of a thread pool is its ability to efficiently distribute workloads across multiple worker threads, especially in compute-bound scenarios where large datasets need to be processed concurrently. A powerful method to achieve this is the `parallelFor` function, which provides a high-level abstraction for dividing tasks across multiple threads.

The `parallelFor` method splits the work into chunks that are distributed among the available worker threads, allowing them to process portions of the workload in parallel. This technique not only improves performance by keeping all CPU cores busy but also simplifies the code by abstracting away the lower-level details of task management. Let's take a closer look at how this function works and the benefits it offers.

### Design of `parallelFor`

Before anything else, the `parallelFor` function should take in the task (in the form of a callable function) and the total number of items that need to be processed.

Here is how we define the function signature.

```cpp
template<class Func>
void parallelFor(Func&& func, size_t total)
```

- `Func&& func` is the task we want to apply to each chunk of the workload. It’s passed as a universal reference, meaning it can be any callable object (e.g., function, lambda, or functor).
- `size_t total` represents the total number of items to process.

We need to divide the total workload into smaller chunks to distribute them evenly among the available threads. To do that, we calculate the size of each chunk based on the number of worker threads in the pool.

```cpp
size_t chunkSize = total / workers_.size();
```

- `total` is the total number of items we need to process.
- `workers_.size()` is the number of worker threads available in the thread pool.

This calculation tells us how many items each thread will handle.

Now, we need to store the results of the task executions in `std::future` objects, which will allow us to retrieve the results later. We'll use a `std::vector<std::future<void>>` to store these futures.

```cpp
std::vector<std::future<void>> futures;
```

This vector will hold the `std::future` objects for each task that is submitted to the thread pool. Each task represents the processing of a chunk of the total workload.

Next, we need to iterate through each worker thread and assign a chunk of the workload for it to process. Each iteration will determine the start and end indices of the chunk for that specific thread.

We start by writing a loop that iterates through all available worker threads, for each thread, we calculate the chunk of data it will process. The starting index is straightforward, it's the thread index multiplied by the chunk size. The ending index needs to ensure that the last thread handles any remaining items.

```cpp
// Loop through each worker thread  
for (size_t i = 0; i < workers_.size(); ++i)  
{  
    // Calculate the start index for the current chunk  
    size_t chunkStart = i * chunkSize;  
  
    // Calculate the end index for the current chunk, ensuring the last chunk covers the remainder  
    size_t chunkEnd = (i == workers_.size() - 1) ? total : chunkStart + chunkSize;  
  
    // Enqueue the function 'f' with its corresponding chunk of data  
    futures.emplace_back(enqueue(func, i, chunkStart, chunkEnd));  
}
```

This ensures that the last thread covers any leftover items when the total number of items is not perfectly divisible by the number of threads.

After all the tasks are enqueued, we need to ensure that all threads finish processing before continuing. We do this by calling `get()` on each `std::future` object, which blocks until the corresponding task is complete.

```cpp
// Wait for all tasks to finish by calling get() on each future
for (auto& future : futures) future.get();
```

By calling `get()`, we ensure that the `parallelFor` function doesn't return until all the tasks have been processed.

Final version

```cpp
template<class Func>
void parallelFor(Func&& func, size_t total)
{
    // Ensure the pool is started before accepting new tasks
    start();

    // Calculate the size of each chunk based on the total items and the number of threads
    size_t chunkSize = total / workers_.size();

    // Vector to hold future objects corresponding to each chunk's execution
    std::vector<std::future<void>> futures;

    // Loop through each worker thread
    for (size_t i = 0; i < workers_.size(); ++i)
    {
        // Calculate the start index for the current chunk
        size_t chunkStart = i * chunkSize;

        // Calculate the end index for the current chunk, ensuring the last chunk covers the remainder
        size_t chunkEnd = (i == workers_.size() - 1) ? total : chunkStart + chunkSize;

        // Enqueue the function 'func' with its corresponding chunk of data
        futures.emplace_back(enqueue(func, i, chunkStart, chunkEnd));
    }

    // Wait for all tasks to finish by calling get() on each future
    for (auto& future : futures) future.get();
}
```

## Results

To benchmark the effectiveness of the thread pool, we conducted a performance evaluation using a simple algorithm that performs summation over a range of numbers, iterating up to one billion (1,000,000,000). This test provides a clear illustration of how task distribution across worker threads impacts overall execution time.

We divided our benchmarking into three categories, sequential execution, parallel execution with thread creation/deletion, and execution using a persistent thread pool. We averaged the results over multiple samples to ensure accuracy, testing on an 8-core machine with `std::chrono::high_resolution_clock` for precise timing. All tests were performed in release mode, using MinGW64, with compiler optimizations turned off for consistency.

```cpp
// Simple summation function  
void summation(size_t threadId, size_t start, size_t end, std::vector<long long>& results)  
{  
    long long sum = 0;  
    for (size_t i = start; i < end; ++i) sum += i;
    
    // Store the result for this thread  
    results[threadId] = sum; 
}
```

Each worker will store its result in the following

```cpp
auto & pool = ThreadPool::instance();

// Vector to store the sum result of each thread (One result per thread)
std::vector<long long> results(pool.getWorkerCount(), 0);
```

we wrap the summation function to send it to the pool

```cpp
std::function<void(size_t, size_t, size_t)> func = [&results](size_t threadId, size_t chunkStart, size_t chunkEnd)  
{  
  summation(threadId, chunkStart, chunkEnd, results);  
};
```

We test in release mode using MinGW64 and optimizations turned off. For timing we use `std::chrono::high_resolution_clock`. Results are based on averaging ten samples.

### Benchmarking Sequential Execution

First, we measured the time taken to perform the summation sequentially, without any threads.

```cpp
func(0, 0, 1'000'000'000);
```

The average time taken across ten trials was **321 ms**.

This is the baseline, the performance of the task without any parallelization.

### Benchmarking with Thread Creation/Deletion Overhead

Next, we simulated a scenario in which worker threads are created and destroyed for each iteration of the summation task. This represents the traditional method of handling parallel execution where threads are not reused.

```cpp
for (int i = 0; i < 100; ++i)  
{  
      pool.parallelFor(func, size);
      pool.stop(); // Recreate threads on each iteration
}
```

The average execution time was **56 ms**.

Compared to the sequential baseline, this shows a significant improvement, reducing the time by approximately 82%. However, the frequent creation and destruction of threads still introduces unnecessary overhead.

### Benchmarking with Persistent Thread Pool

Finally, we tested the performance of the persistent thread pool, where threads are initialized once and reused for subsequent tasks.

```cpp
for (int i = 0; i < 100; ++i)  
{  
      pool.parallelFor(func, size);
}
```

The average execution time for this method was **45 ms**, representing an additional improvement of roughly 25% over the conventional parallel approach with thread creation and deletion. This demonstrates the effectiveness of reducing thread lifecycle management overhead by reusing worker threads.

### Thread Lifecycle Overhead Comparison

By comparing the results, we can infer the percentage reduction in overhead due to thread creation and deletion. When using a persistent thread pool, the time required for task execution was reduced by approximately 20% (from 56 ms to 45 ms). This indicates that a significant portion of the overhead in the conventional parallel model stems from managing thread lifecycles rather than the task execution itself. In our tests, approximately **20% of the total execution time** in the conventional parallel model is spent on thread creation and destruction.

### Assumptions and Settings

The benchmarks were conducted on an 8-core machine, with a summation algorithm as the workload. The number of worker threads in the thread pool was set to match the number of hardware threads (8). All tests were performed with optimizations turned off to focus on the raw impact of threading mechanisms rather than compiler optimizations. These settings reflect typical use cases for thread pools in multi-threaded applications, where the goal is to improve performance on multi-core processors by distributing workloads efficiently.

The results assume that the test machine has sufficient resources and minimal external interference (e.g., background processes). The summation task was chosen due to its simplicity and predictability, ensuring that variations in execution time are attributable primarily to threading behavior rather than algorithmic complexity.

## Conclusion

Our thread pool is clearly faster than creating and destroying threads for each parallel task. By reusing worker threads, the thread pool minimizes the overhead associated with thread lifecycle management, resulting in a measurable reduction in execution time. In our benchmarks, the thread pool improved performance by approximately 20% compared to conventional parallelism, where threads are frequently created and destroyed.

It uses fewer resources, scales better and starts tasks sooner. For compute-bound work, the gain grows with the number of tasks. It also keeps thread management out of the code that uses it, which stays shorter and easier to maintain.

Whenever a program runs many short tasks in parallel, a thread pool is worth having, and the more cores the machine has, the more it pays off.

The same design works as the base of web servers, data processing pipelines and other concurrent software.
